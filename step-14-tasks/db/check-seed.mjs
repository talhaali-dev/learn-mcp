import assert from 'node:assert/strict';
import pg from 'pg';

const { NEON_URL, ORG_ID } = process.env;
if (!NEON_URL || !ORG_ID) throw new Error('Set NEON_URL to the connector URL and ORG_ID to the company ID.');
const tables = ['customers', 'categories', 'products', 'orders', 'order_items', 'staging.flat_sales'];
const db = new pg.Client({ connectionString: NEON_URL });
await db.connect();
try {
  for (const table of tables) {
    const relation = table.includes('.') ? table : `public.${table}`;
    const forced = (await db.query('SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = $1::regclass', [relation])).rows[0];
    assert.ok(forced.relrowsecurity && forced.relforcerowsecurity, `${table}: RLS must remain forced`);
    await db.query('BEGIN');
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [ORG_ID]);
    const own = Number((await db.query(`SELECT count(*) AS count FROM ${relation}`)).rows[0].count);
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    await db.query("SELECT set_config('app.tenant_id', $1, true)", ['demo-stockroom']);
    const source = Number((await db.query(`SELECT count(*) AS count FROM ${relation}`)).rows[0].count);
    await db.query('ROLLBACK');
    assert.equal(own, source, `${table}: company count differs from the sample`);
    console.log(`${table}: ${own} company row(s), RLS forced`);
  }
} finally {
  await db.end();
}
