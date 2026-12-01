import assert from 'node:assert/strict';
import pg from 'pg';
import { listOrders, salesSummary } from '../src/orders.ts';

const { NEON_URL, ORG_ID } = process.env;
if (!NEON_URL || !ORG_ID) throw new Error('Set NEON_URL to the Step 10 connector URL and ORG_ID to the connected company.');
const db = new pg.Client({ connectionString: NEON_URL });
await db.connect();
try {
  await db.query('BEGIN');
  await db.query("SELECT set_config('app.tenant_id', $1, true)", [ORG_ID]);
  const monthly = await salesSummary(db, ORG_ID, 'month');
  const expected = new Map([['2026-09', '4550.00'], ['2026-10', '7510.00'], ['2026-11', '10975.00']]);
  for (const [month, revenue] of expected) {
    const row = monthly.rows.find((item) => item.label === month);
    assert.equal(Number(row?.revenue).toFixed(2), revenue, `${month} revenue`);
  }
  const november = await listOrders(db, ORG_ID, { from: '2026-11-01', to: '2026-11-30', limit: 20 });
  assert.equal(november.orders.length, 5);
  assert.equal(november.nextCursor, null);
  await db.query('COMMIT');

  await db.query('BEGIN');
  await db.query("SELECT set_config('app.tenant_id', $1, true)", ['another-company']);
  const foreign = await listOrders(db, 'another-company', { from: '2026-11-01', to: '2026-11-30', limit: 20 });
  assert.equal(foreign.orders.length, 0);
  const unfiltered = await db.query("SELECT count(*)::int AS count FROM orders WHERE order_id LIKE 'mock-2026-%'");
  assert.equal(unfiltered.rows[0].count, 0);
  await db.query('ROLLBACK');
  console.log('Review demo verified: 3 monthly totals, 5 November orders, and tenant isolation.');
} finally {
  await db.end();
}
