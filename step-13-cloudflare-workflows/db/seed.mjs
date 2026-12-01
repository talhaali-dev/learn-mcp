import pg from 'pg';

const { NEON_URL, ORG_ID } = process.env;
if (!NEON_URL || !ORG_ID) throw new Error('Set NEON_URL and ORG_ID (your Better Auth organization ID).');
if (ORG_ID === 'demo-stockroom') throw new Error('Use your own company ID, not the demo ID.');
const client = new pg.Client({ connectionString: NEON_URL, ssl: { rejectUnauthorized: true } });
await client.connect();
try {
  await client.query('BEGIN');
  const role = (await client.query('SELECT current_user AS name')).rows[0].name;
  if (role === 'stockroom_connector') throw new Error('Seed with the migration owner role, never the Worker connector.');
  // This copies sample rows into the signed-in company; it never accepts an
  // organization ID from an MCP tool call.
  const copies = [
    ['staging.flat_sales', 'raw_id, order_id, ordered_at, customer_id, customer_name, customer_email, customer_city, product_id, product_name, category_name, unit_price, quantity, extra_products'],
    ['customers', 'customer_id, name, email, city'],
    ['categories', 'category_id, name'],
    ['products', 'product_id, category_id, name, catalog_price'],
    ['orders', 'order_id, customer_id, ordered_at'],
    ['order_items', 'order_id, line_no, product_id, quantity, unit_price'],
  ];
  // The owner bypasses RLS only inside this locked transaction while copying
  // its own demo data. FORCE is restored before any change becomes visible.
  for (const [table] of copies) await client.query(`ALTER TABLE ${table} NO FORCE ROW LEVEL SECURITY`);
  for (const [table, columns] of copies) {
    const result = await client.query(
      `INSERT INTO ${table} (org_id, ${columns}) SELECT $1, ${columns} FROM ${table} WHERE org_id = 'demo-stockroom' ON CONFLICT DO NOTHING`,
      [ORG_ID],
    );
    console.log(`${table}: ${result.rowCount} row(s) copied`);
  }
  for (const [table] of copies) await client.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
  await client.query('COMMIT');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  await client.end();
}
