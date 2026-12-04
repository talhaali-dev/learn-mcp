import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dryRun = process.argv[2] === '--dry-run';
const d1 = process.env.INVENTORY_D1_ID;
const hyperdrive = process.env.INVENTORY_HYPERDRIVE_ID;
const origin = process.env.INVENTORY_PUBLIC_ORIGIN;
const secrets = process.env.INVENTORY_SECRETS_FILE;
const placeholder = '00000000-0000-4000-8000-000000000000';

function wrangler(config, ...args) {
  const result = spawnSync(process.execPath,['node_modules/wrangler/bin/wrangler.js',...args,'--config',config],{ stdio:'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('Wrangler ' + args[0] + ' failed.');
}

try {
  if (process.argv.length > (dryRun ? 3 : 2)) throw new Error('Usage: node scripts/release.mjs [--dry-run]');
  if (!/^https:\/\/[A-Za-z0-9.-]+$/.test(origin ?? '')) throw new Error('Set INVENTORY_PUBLIC_ORIGIN to the HTTPS production origin.');
  if (!/^[a-f0-9]{32}$/i.test(hyperdrive ?? '')) throw new Error('Set INVENTORY_HYPERDRIVE_ID to a cache-disabled Hyperdrive binding.');
  if ((!dryRun || d1) && (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(d1 ?? '') || d1 === placeholder))
    throw new Error('Set INVENTORY_D1_ID to the dedicated production auth database.');
  if (!dryRun && !secrets) throw new Error('Set INVENTORY_SECRETS_FILE to the path of a private Wrangler secrets JSON file.');

  const config = JSON.parse(readFileSync('wrangler.jsonc','utf8'));
  config.workers_dev = new URL(origin).hostname.endsWith('.workers.dev');
  config.preview_urls = false;
  if (!config.workers_dev) config.routes = [{ pattern:new URL(origin).hostname, custom_domain:true }];
  config.vars.PUBLIC_URL = origin;
  config.d1_databases[0].database_name = 'learn-mcp-step-21-auth';
  config.d1_databases[0].database_id = d1 ?? placeholder;
  config.hyperdrive = [{ binding:'HYPERDRIVE',id:hyperdrive }];
  const scratch = mkdtempSync(join(tmpdir(),'stockroom-inventory-release-'));
  const configFile = '.wrangler-release-' + scratch.split('-').at(-1) + '.json';
  try {
    writeFileSync(configFile,JSON.stringify(config),{ flag:'wx',mode:0o600 });
    if (dryRun) {
      wrangler(configFile,'deploy','--dry-run','--outdir',join(scratch,'bundle'));
    } else {
      wrangler(configFile,'d1','migrations','apply','AUTH_DB','--remote');
      wrangler(configFile,'deploy','--secrets-file',secrets);
    }
  } finally {
    rmSync(configFile,{ force:true });
    rmSync(scratch,{ recursive:true,force:true });
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
