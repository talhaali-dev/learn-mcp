import { spawnSync } from 'node:child_process';

// Use direct owner connections for migrations. Never print their URLs.
const targets = [process.env.NEON_URL, process.env.ENTERPRISE_NEON_URL].filter(Boolean);
if (targets.length !== 2) throw new Error('Set NEON_URL and ENTERPRISE_NEON_URL to direct owner URLs.');
if (targets[0] === targets[1]) throw new Error('Shared and enterprise migration targets must differ.');
for (const [index, url] of targets.entries()) {
  const result = spawnSync(process.execPath, ['db/migrate.mjs'], {
    env: { ...process.env, NEON_URL: url }, stdio: 'inherit',
  });
  if (result.status !== 0) throw new Error(`Migration target ${index + 1} failed.`);
}
