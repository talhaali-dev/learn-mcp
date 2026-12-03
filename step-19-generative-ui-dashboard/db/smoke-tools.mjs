import assert from 'node:assert/strict';
import pg from 'pg';
import { createOrder, listOrders, salesForecast, salesKpis, salesSummary } from '../src/orders.ts';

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
  // This historical fixture stays inside the rollback and makes the forecast deterministic.
  const orgId = 'demo-stockroom';
  for (const [month, quantity] of [[1, 1], [2, 2], [3, 3], [4, 4]]) {
    await createOrder(db, orgId, {
      customerId: 'CUS-1', orderedAt: `2001-0${month}-01`, items: [{ productId: 'PROD-1', quantity }],
    });
  }
  const period = { from: '2001-01-01', to: '2001-03-31' };
  assert.deepEqual(await salesKpis(db, orgId, period), {
    ...period, revenue: '27.00', orders: 3, units: '6', average: '9.00',
  });
  const trend = await salesSummary(db, orgId, 'month', period);
  assert.deepEqual(trend.rows.map(({ label }) => label), ['2001-01', '2001-02', '2001-03']);
  const forecast = await salesForecast(db, orgId, { year: 2001, quarter: 2 });
  assert.deepEqual(forecast.rows.map(({ estimate, actual }) => [estimate, Number(actual)]),
    [['9.00', 18], ['9.00', 0], ['9.00', 0]]);
  const missing = await salesForecast(db, orgId, { year: 2001, quarter: 1 });
  assert.ok(missing.rows.every(({ estimate }) => estimate === null));
  await db.query("SELECT set_config('app.tenant_id', $1, true)", ['different-company']);
  assert.equal((await salesKpis(db, orgId, period)).orders, 0);
  assert.equal((await salesSummary(db, orgId, 'month', period)).rows.length, 0);
  assert.ok((await salesForecast(db, orgId, { year: 2001, quarter: 2 })).rows.every(({ estimate, actual }) =>
    estimate === null && actual === '0'));
  console.log('Order pricing and pagination, dashboard queries, forecast abstention, and cross-tenant dashboard isolation passed.');
} finally {
  await db.query('ROLLBACK');
  await db.end();
}
