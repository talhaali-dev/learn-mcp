import { loadEnvFile } from 'node:process';
import { spawn } from 'node:child_process';

loadEnvFile('.dev.vars');
if (!process.env.NEON_URL) throw new Error('Put the Step 06 development connector URL in .dev.vars.');
const child = spawn('node_modules/.bin/wrangler', ['dev'], {
  stdio: 'inherit', env: {
    ...process.env,
    CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: process.env.NEON_URL,
  },
});
child.on('exit', (code) => { process.exitCode = code ?? 1; });
