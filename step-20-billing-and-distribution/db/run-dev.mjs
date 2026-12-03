import { loadEnvFile } from 'node:process';
import { spawn } from 'node:child_process';

loadEnvFile('.dev.vars');
if (!process.env.NEON_URL) throw new Error('Put the Step 20 development connector URL in .dev.vars.');
const enterpriseUrl = process.env.ENTERPRISE_NEON_URL;
if (!enterpriseUrl) throw new Error('Put the Step 20 enterprise connector URL in .dev.vars.');
const port = new URL(process.env.PUBLIC_URL ?? 'http://localhost:8787').port || '8787';
const child = spawn('node_modules/.bin/wrangler', ['dev', '--port', port], {
  stdio: 'inherit', env: {
    ...process.env,
    CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: process.env.NEON_URL,
    CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_ENTERPRISE_HYPERDRIVE: enterpriseUrl,
  },
});
child.on('exit', (code) => { process.exitCode = code ?? 1; });
