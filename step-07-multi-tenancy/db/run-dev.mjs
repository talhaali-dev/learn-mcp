import { loadEnvFile } from 'node:process';
import { spawn } from 'node:child_process';

loadEnvFile('.dev.vars');
if (!process.env.NEON_URL) throw new Error('Put the Step 07 development connector URL in .dev.vars.');
const enterpriseUrl = new URL(process.env.NEON_URL);
enterpriseUrl.pathname = '/stockroom_enterprise';
const child = spawn('node_modules/.bin/wrangler', ['dev'], {
  stdio: 'inherit', env: {
    ...process.env,
    CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: process.env.NEON_URL,
    CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_ENTERPRISE_HYPERDRIVE: enterpriseUrl.toString(),
  },
});
child.on('exit', (code) => { process.exitCode = code ?? 1; });
