import assert from 'node:assert/strict';
import pg from 'pg';

if (!process.env.NEON_URL) throw new Error('Set NEON_URL to the connector role URL.');
const tables = ['public.customers', 'public.categories', 'public.products', 'public.orders',
  'public.order_items', 'staging.flat_sales', 'staging.nf1_sales',
  'staging.nf2_orders', 'staging.nf2_order_lines'];
const client = new pg.Client({ connectionString: process.env.NEON_URL });
await client.connect();
try {
  const role = (await client.query('SELECT current_user AS name, rolbypassrls FROM pg_roles WHERE rolname = current_user')).rows[0];
  assert.equal(role.name, 'stockroom_connector');
  assert.equal(role.rolbypassrls, false);
  for (const table of tables) {
    const [schema, name] = table.split('.');
    const policy = (await client.query(`SELECT c.relrowsecurity, c.relforcerowsecurity,
      p.qual, p.with_check FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_policies p ON p.schemaname = n.nspname AND p.tablename = c.relname
      WHERE n.nspname = $1 AND c.relname = $2`, [schema, name])).rows[0];
    assert.ok(policy?.relrowsecurity && policy?.relforcerowsecurity, `${table}: RLS must be forced`);
    assert.match(policy.qual, /app\.tenant_id/);
    assert.match(policy.with_check, /app\.tenant_id/, `${table}: explicit WITH CHECK missing`);

    // Deliberate missing WHERE: RLS must still keep the other company out.
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', $1, true)", ['demo-stockroom']);
    const own = Number((await client.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);
    await client.query('ROLLBACK');
    assert.ok(own > 0, `${table}: expected demo rows to prove this test is useful`);

    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', $1, true)", ['another-company']);
    const other = Number((await client.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);
    await client.query('ROLLBACK');
    assert.equal(other, 0, `${table}: cross-company rows leaked`);

    // A query outside the tenant transaction must fail closed.
    const unset = Number((await client.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);
    assert.equal(unset, 0, `${table}: unset company saw rows`);
  }
  await client.query('BEGIN');
  await client.query("SELECT set_config('app.tenant_id', $1, true)", ['another-company']);
  await assert.rejects(client.query(`INSERT INTO customers (org_id, customer_id, name, email, city)
    VALUES ('demo-stockroom', 'probe', 'Probe', 'probe@example.test', 'Probe')`), /row-level security/i);
  await client.query('ROLLBACK');
  console.log(`RLS matrix passed for ${tables.length} tables; unfiltered reads, explicit WITH CHECK, and out-of-transaction reads verified.`);
} finally {
  await client.end();
}

// On an isolated development branch, prove the policy audit rejects a planted
// weak WITH CHECK. The policy change and its rollback share one transaction.
if (process.env.OWNER_URL) {
  const owner = new pg.Client({ connectionString: process.env.OWNER_URL });
  await owner.connect();
  try {
    await owner.query('BEGIN');
    await owner.query('ALTER POLICY tenant_rows ON public.customers WITH CHECK (true)');
    const weak = (await owner.query(`SELECT with_check FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'customers' AND policyname = 'tenant_rows'`)).rows[0].with_check;
    assert.doesNotMatch(weak, /app\.tenant_id/);
    console.log('Negative control passed: the planted weak WITH CHECK was detected.');
  } finally {
    await owner.query('ROLLBACK');
    await owner.end();
  }
}
