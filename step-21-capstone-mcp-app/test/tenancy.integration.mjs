import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import { listLowStock } from '../src/inventory.ts';

test('connector role and low-stock query keep both seeded companies isolated', async () => {
  const { NEON_TEST_URL, INVENTORY_COMPANY_A, INVENTORY_COMPANY_B } = process.env;
  assert.ok(NEON_TEST_URL && INVENTORY_COMPANY_A && INVENTORY_COMPANY_B,
    'Set NEON_TEST_URL to the seeded test branch connector URL and provide both fixture company IDs.');
  assert.notEqual(INVENTORY_COMPANY_A, INVENTORY_COMPANY_B);

  const db = new pg.Client({ connectionString: NEON_TEST_URL });
  await db.connect();
  try {
    const role = await db.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user');
    assert.deepEqual(role.rows, [{ rolsuper: false, rolbypassrls: false }]);
    const policies = await db.query(`
      SELECT relname, relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE oid IN ('products'::regclass, 'stock_movements'::regclass)
      ORDER BY relname
    `);
    assert.deepEqual(policies.rows, ['products', 'stock_movements'].map((relname) => ({
      relname, relrowsecurity: true, relforcerowsecurity: true,
    })));
    assert.equal((await db.query('SELECT org_id FROM products')).rowCount, 0);

    for (const [company, otherCompany, expected] of [
      [INVENTORY_COMPANY_A, INVENTORY_COMPANY_B, 8],
      [INVENTORY_COMPANY_B, INVENTORY_COMPANY_A, 17],
    ]) {
      await db.query('BEGIN');
      try {
        await db.query("SELECT set_config('app.tenant_id', $1, true)", [company]);
        for (const table of ['products', 'stock_movements']) {
          const visible = await db.query(`SELECT DISTINCT org_id FROM ${table}`);
          assert.deepEqual(visible.rows, [{ org_id: company }]);
        }
        const page = await listLowStock(db, company, { limit: 25 });
        assert.equal(page.rows.find(({ sku }) => sku === 'BX-100')?.onHand, expected);
        assert.deepEqual((await listLowStock(db, otherCompany, { limit: 25 })).rows, []);
      } finally {
        await db.query('ROLLBACK');
      }
    }
    assert.equal((await db.query('SELECT org_id FROM stock_movements')).rowCount, 0);
  } finally {
    await db.end();
  }
});
