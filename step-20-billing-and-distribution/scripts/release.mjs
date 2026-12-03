import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [environment, option, ...extra] = process.argv.slice(2);
const dryRun = option === '--dry-run';
const environments = ['staging', 'production'];

try {
  if (!environments.includes(environment) || (option && !dryRun) || extra.length)
    throw new Error('Usage: node scripts/release.mjs staging|production [--dry-run]');

  const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'));
  const bindings = readBindings();
  const target = config.env[environment];
  const ids = bindings[environment];
  target.d1_databases[0].database_id = ids.d1;
  target.hyperdrive[0].id = ids.sharedHyperdrive;
  target.hyperdrive[1].id = ids.enterpriseHyperdrive;
  target.kv_namespaces[0].id = ids.settingsKv;

  const secrets = dryRun ? null : readSecrets();
  const scratch = mkdtempSync(join(tmpdir(), 'stockroom-step20-'));
  // Wrangler resolves entry points and migrations relative to its config file.
  const configFile = '.wrangler-release-' + scratch.split('-').at(-1) + '.json';
  try {
    writeFileSync(configFile, JSON.stringify(config), { flag: 'wx', mode: 0o600 });
    const args = ['--config', configFile, '--env', environment];
    if (dryRun) {
      wrangler('deploy', ...args, '--dry-run', '--outdir', join(scratch, 'bundle'));
    } else {
      const secretsFile = join(scratch, 'secrets.json');
      writeFileSync(secretsFile, JSON.stringify(secrets), { mode: 0o600 });
      wrangler('d1', 'migrations', 'apply', 'AUTH_DB', ...args, '--remote');
      const tag = process.env.GITHUB_SHA?.slice(0, 12);
      wrangler('deploy', ...args, '--secrets-file', secretsFile, ...(tag ? ['--tag', tag] : []));
    }
  } finally {
    rmSync(configFile, { force: true });
    rmSync(scratch, { recursive: true, force: true });
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

function readBindings() {
  let bindings;
  try {
    bindings = JSON.parse(process.env.STEP20_BINDINGS_JSON);
  } catch {
    throw new Error('Set STEP20_BINDINGS_JSON to the configured Cloudflare environment binding IDs.');
  }

  const formats = {
    d1: /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i,
    sharedHyperdrive: /^[0-9a-f]{32}$/i,
    enterpriseHyperdrive: /^[0-9a-f]{32}$/i,
    settingsKv: /^[0-9a-f]{32}$/i,
  };
  const seen = new Set();
  for (const stage of environments) {
    if (stage !== environment && bindings?.[stage] === undefined) continue;
    for (const [name, format] of Object.entries(formats)) {
      const value = bindings?.[stage]?.[name];
      if (typeof value !== 'string' || !format.test(value))
        throw new Error(`Invalid or missing Cloudflare binding ID: ${stage}.${name}.`);
      if (seen.has(value.toLowerCase()))
        throw new Error(`Each environment and tenant tier must use its own binding: ${stage}.${name}.`);
      seen.add(value.toLowerCase());
    }
  }
  return bindings;
}

function readSecrets() {
  const names = ['BETTER_AUTH_SECRET', 'CONFIRMATION_SECRET'];
  const secrets = Object.fromEntries(names.map((name) => {
    const value = process.env[name];
    if (!value || Buffer.byteLength(value) < 32 || value.startsWith('replace-with-'))
      throw new Error(`Set a generated value of at least 32 bytes for ${name}.`);
    return [name, value];
  }));
  if (secrets.BETTER_AUTH_SECRET === secrets.CONFIRMATION_SECRET)
    throw new Error('Use separate secrets for OAuth and confirmations.');
  const billingKeys = ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PRO_PRICE', 'STRIPE_TEAM_PRICE'];
  const [stripeKey, webhookKey, pro, team] = billingKeys.map((name) => process.env[name]);
  if (!/^(sk|rk)_test_[a-zA-Z0-9]+$/.test(stripeKey ?? '') || !/^whsec_[a-zA-Z0-9]+$/.test(webhookKey ?? '') ||
    !/^price_[a-zA-Z0-9]+$/.test(pro ?? '') || !/^price_[a-zA-Z0-9]+$/.test(team ?? '') || pro === team)
    throw new Error('Configure the Stripe test key, webhook signing secret and two distinct monthly test price IDs.');
  return { ...secrets, ...Object.fromEntries(billingKeys.map((name) => [name, process.env[name]])) };
}

function wrangler(...args) {
  const { status, error } = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...args], {
    stdio: 'inherit',
  });
  if (error) throw error;
  if (status !== 0) throw new Error(`Wrangler ${args[0]} failed.`);
}
