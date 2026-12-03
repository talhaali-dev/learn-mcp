import pg from 'pg';

const { NEON_URL, ORG_ID } = process.env;
if (!NEON_URL || !ORG_ID) throw new Error('Set NEON_URL to the Step 10 connector URL and ORG_ID to the connected company.');
if (ORG_ID === 'demo-stockroom') throw new Error('Seed the connected company, not the shared demo ID.');

const customers = [
  ['mock-c100', 'Northside Market', 'orders@northside.example', 'Seattle'],
  ['mock-c200', 'Harbor Supply', 'orders@harbor.example', 'Portland'],
  ['mock-c300', 'Cedar Retail', 'orders@cedar.example', 'Tacoma'],
  ['mock-c400', 'Summit Distributors', 'orders@summit.example', 'Spokane'],
];
const categories = [
  ['mock-packaging', 'Packaging'],
  ['mock-supplies', 'Shipping Supplies'],
  ['mock-equipment', 'Equipment'],
];
const products = [
  ['mock-p100', 'mock-supplies', 'Packing Tape', 25],
  ['mock-p200', 'mock-packaging', 'Shipping Cartons', 40],
  ['mock-p300', 'mock-supplies', 'Label Rolls', 20],
  ['mock-p400', 'mock-equipment', 'Handheld Scanner', 180],
];
const orders = [
  ['mock-2026-09-01', 'mock-c100', '2026-09-04', [['mock-p200', 30], ['mock-p300', 40]]],
  ['mock-2026-09-02', 'mock-c200', '2026-09-16', [['mock-p100', 50]]],
  ['mock-2026-09-03', 'mock-c300', '2026-09-25', [['mock-p400', 5], ['mock-p200', 10]]],
  ['mock-2026-10-01', 'mock-c100', '2026-10-03', [['mock-p200', 40], ['mock-p300', 50]]],
  ['mock-2026-10-02', 'mock-c200', '2026-10-11', [['mock-p100', 60]]],
  ['mock-2026-10-03', 'mock-c300', '2026-10-19', [['mock-p400', 7], ['mock-p200', 15]]],
  ['mock-2026-10-04', 'mock-c400', '2026-10-27', [['mock-p200', 20], ['mock-p100', 30]]],
  ['mock-2026-11-01', 'mock-c100', '2026-11-04', [['mock-p200', 45], ['mock-p300', 60]]],
  ['mock-2026-11-02', 'mock-c200', '2026-11-10', [['mock-p100', 75], ['mock-p300', 40]]],
  ['mock-2026-11-03', 'mock-c300', '2026-11-15', [['mock-p400', 4], ['mock-p200', 20]]],
  ['mock-2026-11-04', 'mock-c400', '2026-11-22', [['mock-p200', 30], ['mock-p100', 40]]],
  ['mock-2026-11-05', 'mock-c100', '2026-11-28', [['mock-p400', 6], ['mock-p100', 20]]],
];

const client = new pg.Client({ connectionString: NEON_URL });
await client.connect();
try {
  await client.query('BEGIN');
  const role = (await client.query('SELECT current_user AS name')).rows[0].name;
  if (role !== 'stockroom_connector') throw new Error('Use the tenant-scoped Worker connector role.');
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [ORG_ID]);

  for (const [id, name, email, city] of customers) await client.query(
    'INSERT INTO customers (org_id, customer_id, name, email, city) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',
    [ORG_ID, id, name, email, city]);
  for (const [id, name] of categories) await client.query(
    'INSERT INTO categories (org_id, category_id, name) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
    [ORG_ID, id, name]);
  const prices = new Map();
  for (const [id, categoryId, name, price] of products) {
    prices.set(id, price);
    await client.query('INSERT INTO products (org_id, product_id, category_id, name, catalog_price) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',
      [ORG_ID, id, categoryId, name, price]);
  }
  for (const [id, customerId, date, items] of orders) {
    await client.query('INSERT INTO orders (org_id, order_id, customer_id, ordered_at) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
      [ORG_ID, id, customerId, date]);
    for (const [index, [productId, quantity]] of items.entries()) await client.query(
      'INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING',
      [ORG_ID, id, index + 1, productId, quantity, prices.get(productId)]);
  }
  const totals = await client.query(`SELECT to_char(o.ordered_at, 'YYYY-MM') AS month,
    count(DISTINCT o.order_id)::int AS orders, sum(i.quantity * i.unit_price)::numeric(12,2)::text AS revenue
    FROM orders o JOIN order_items i USING (org_id, order_id)
    WHERE o.org_id = $1 AND o.order_id LIKE 'mock-2026-%'
    GROUP BY 1 ORDER BY 1`, [ORG_ID]);
  await client.query('COMMIT');
  console.log('Fictional review dataset ready for the connected company:', totals.rows);
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  await client.end();
}
