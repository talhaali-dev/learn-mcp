import assert from 'node:assert/strict';
import pg from 'pg';
import { createOrder, listOrders, salesSummary } from '../src/orders.ts';

if (!process.env.NEON_URL) throw new Error('Set NEON_URL to the connector role URL.');
const db = new pg.Client({ connectionString: process.env.NEON_URL });
await db.connect();
try {
  await db.query('BEGIN');
  await db.query("SELECT set_config('app.tenant_id', $1, true)", ['demo-stockroom']);
  const first = await listOrders(db, 'demo-stockroom', { limit: 1 });
  assert.equal(first.orders.length, 1);
  assert.ok(first.nextCursor);
  const second = await listOrders(db, 'demo-stockroom', { limit: 1, cursor: first.nextCursor });
  assert.equal(second.orders.length, 1);
  assert.notEqual(first.orders[0].order_id, second.orders[0].order_id);
  for (const groupBy of ['month', 'product', 'customer']) {
    const summary = await salesSummary(db, 'demo-stockroom', groupBy);
    assert.ok(summary.rows.length > 0, `${groupBy} summary was empty`);
  }
  const order = await createOrder(db, 'demo-stockroom', {
    customerId: 'CUS-1', orderedAt: '2026-11-30', items: [{ productId: 'PROD-1', quantity: 2 }],
  });
  assert.equal(order.total, '9.00');
  const inserted = await db.query('SELECT unit_price::text AS price FROM order_items WHERE org_id = $1 AND order_id = $2',
    ['demo-stockroom', order.orderId]);
  assert.equal(inserted.rows[0].price, '4.50');
  console.log('Order pagination, all sales summaries, and transactional order pricing passed.');
} finally {
  await db.query('ROLLBACK');
  await db.end();
}
