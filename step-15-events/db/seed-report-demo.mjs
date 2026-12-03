import { loadEnvFile } from 'node:process';
import pg from 'pg';

loadEnvFile('.dev.vars');
const { NEON_URL, ORG_ID } = process.env;
if (!NEON_URL || !ORG_ID || ORG_ID === 'demo-stockroom')
  throw new Error('Set NEON_URL for Step 14 and ORG_ID to your connected company.');

const db = new pg.Client({ connectionString: NEON_URL, ssl: { rejectUnauthorized: true } });
await db.connect();
try {
  await db.query('BEGIN');
  await db.query("SELECT set_config('app.tenant_id', $1, true)", [ORG_ID]);
  const step14 = await db.query("SELECT 1 FROM schema_migrations WHERE filename = '0011_report_tasks.sql'");
  if (!step14.rowCount) throw new Error('This database has not received the Step 14 migration.');
  const customers = (await db.query('SELECT customer_id FROM customers WHERE org_id = $1 ORDER BY customer_id', [ORG_ID])).rows;
  const products = (await db.query('SELECT product_id, catalog_price FROM products WHERE org_id = $1 ORDER BY product_id', [ORG_ID])).rows;
  if (customers.length < 2 || products.length < 2) throw new Error('Seed the company catalog before adding report orders.');

  let ordersAdded = 0;
  let linesAdded = 0;
  for (const year of [2025, 2026]) {
    for (let month = 1; month <= 12; month++) {
      for (let slot = 0; slot < 2; slot++) {
        const index = (year - 2025) * 24 + (month - 1) * 2 + slot;
        const orderId = `S14-DEMO-${year}-${String(month).padStart(2, '0')}-${slot + 1}`;
        const orderedAt = `${year}-${String(month).padStart(2, '0')}-${slot ? '18' : '05'}`;
        const customer = customers[index % customers.length];
        const order = await db.query(`INSERT INTO orders (org_id, order_id, customer_id, ordered_at)
          VALUES ($1, $2, $3, $4::date) ON CONFLICT DO NOTHING`, [ORG_ID, orderId, customer.customer_id, orderedAt]);
        ordersAdded += order.rowCount;
        for (let lineNo = 1; lineNo <= 2; lineNo++) {
          const product = products[(index + lineNo - 1) % products.length];
          const quantity = 1 + ((index + lineNo) % 5);
          const line = await db.query(`INSERT INTO order_items
            (org_id, order_id, line_no, product_id, quantity, unit_price)
            VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
          [ORG_ID, orderId, lineNo, product.product_id, quantity, product.catalog_price]);
          linesAdded += line.rowCount;
        }
      }
    }
  }
  const summary = await db.query(`SELECT extract(year FROM o.ordered_at)::integer AS year,
    count(DISTINCT o.order_id)::integer AS orders,
    sum(i.quantity * i.unit_price)::text AS revenue
    FROM orders o JOIN order_items i USING (org_id, order_id)
    WHERE o.org_id = $1 AND o.order_id LIKE 'S14-DEMO-%'
    GROUP BY 1 ORDER BY 1`, [ORG_ID]);
  if (summary.rows.length !== 2 || summary.rows.some((row) => row.orders !== 24))
    throw new Error('The demo report orders are incomplete.');
  await db.query('COMMIT');
  console.log(`Added ${ordersAdded} mock orders and ${linesAdded} lines.`, summary.rows);
} catch (error) {
  await db.query('ROLLBACK');
  throw error;
} finally {
  await db.end();
}
