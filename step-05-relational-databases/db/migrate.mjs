import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import pg from 'pg';

if (!process.env.NEON_URL) throw new Error('Set NEON_URL to the target Neon branch connection string.');
const dir = join(dirname(fileURLToPath(import.meta.url)), 'migrations');
const client = new pg.Client({ connectionString: process.env.NEON_URL, ssl: { rejectUnauthorized: true } });
await client.connect();
try {
  const files = (await readdir(dir)).filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort();
  if (!files.length) throw new Error('No numbered migrations found.');
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock($1)', [50005]);
  await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (filename text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
  const applied = new Map((await client.query('SELECT filename, sha256 FROM schema_migrations')).rows.map((row) => [row.filename, row.sha256]));
  for (const filename of files) {
    const sql = await readFile(join(dir, filename), 'utf8');
    const sha256 = createHash('sha256').update(sql).digest('hex');
    if (applied.has(filename)) {
      if (applied.get(filename) !== sha256) throw new Error(`Applied migration changed: ${filename}`);
      console.log(`Already applied: ${filename}`);
      continue;
    }
    await client.query(sql);
    await client.query('INSERT INTO schema_migrations (filename, sha256) VALUES ($1, $2)', [filename, sha256]);
    console.log(`Applied: ${filename}`);
  }
  await client.query('COMMIT');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  await client.end();
}
