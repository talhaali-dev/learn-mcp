import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import pg from 'pg';

const ownerUrl = process.env.NEON_URL;
const output = process.argv[2];
if (!ownerUrl || !output) throw new Error('Set NEON_URL to the owner connection and pass an output path.');
const password = randomBytes(32).toString('base64url');
const client = new pg.Client({ connectionString: ownerUrl });
await client.connect();
try {
  // base64url has no quote characters, so it is safe in this role DDL literal.
  await client.query(`ALTER ROLE stockroom_connector PASSWORD '${password}'`);
  const connectorUrl = new URL(ownerUrl);
  connectorUrl.username = 'stockroom_connector';
  connectorUrl.password = password;
  await writeFile(output, `${connectorUrl.toString()}\n`, { mode: 0o600 });
} finally {
  await client.end();
}
