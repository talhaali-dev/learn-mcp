import { neon } from '@neondatabase/serverless';
import { z } from 'zod';

export const businessQuestion = z.enum([
  'monthly_revenue', 'top_products', 'best_customers', 'orders_by_month',
  'average_order_value', 'revenue_by_city', 'revenue_by_category',
  'top_customers_by_orders', 'product_units', 'largest_orders',
]);
export type BusinessQuestion = z.infer<typeof businessQuestion>;
export const comparisonQuestion = z.enum(['monthly_revenue', 'top_products', 'customer_cities']);

// These statements are reviewed server code. Tool input can only choose a key;
// it is never interpolated into SQL.
export const businessSql: Record<BusinessQuestion, string> = {
  monthly_revenue: `SELECT to_char(o.ordered_at, 'YYYY-MM') AS month, sum(i.quantity * i.unit_price)::text AS revenue
    FROM orders o JOIN order_items i USING (org_id, order_id) WHERE o.org_id = $1
    GROUP BY 1 ORDER BY 1 LIMIT 24`,
  top_products: `SELECT p.name AS product, sum(i.quantity)::integer AS units, sum(i.quantity * i.unit_price)::text AS revenue
    FROM order_items i JOIN products p USING (org_id, product_id) WHERE i.org_id = $1
    GROUP BY p.product_id, p.name ORDER BY sum(i.quantity * i.unit_price) DESC, p.name LIMIT 10`,
  best_customers: `SELECT c.name AS customer, count(DISTINCT o.order_id)::integer AS orders, sum(i.quantity * i.unit_price)::text AS revenue
    FROM orders o JOIN customers c USING (org_id, customer_id) JOIN order_items i USING (org_id, order_id)
    WHERE o.org_id = $1 GROUP BY c.customer_id, c.name ORDER BY sum(i.quantity * i.unit_price) DESC, c.name LIMIT 10`,
  orders_by_month: `SELECT to_char(ordered_at, 'YYYY-MM') AS month, count(*)::integer AS orders
    FROM orders WHERE org_id = $1 GROUP BY 1 ORDER BY 1 LIMIT 24`,
  average_order_value: `SELECT round(avg(total), 2)::text AS average_order_value FROM (
    SELECT o.order_id, sum(i.quantity * i.unit_price) AS total FROM orders o
    JOIN order_items i USING (org_id, order_id) WHERE o.org_id = $1 GROUP BY o.order_id
    ) totals`,
  revenue_by_city: `SELECT c.city, sum(i.quantity * i.unit_price)::text AS revenue
    FROM orders o JOIN customers c USING (org_id, customer_id) JOIN order_items i USING (org_id, order_id)
    WHERE o.org_id = $1 GROUP BY c.city ORDER BY sum(i.quantity * i.unit_price) DESC, c.city LIMIT 10`,
  revenue_by_category: `SELECT c.name AS category, sum(i.quantity * i.unit_price)::text AS revenue
    FROM order_items i JOIN products p USING (org_id, product_id) JOIN categories c USING (org_id, category_id)
    WHERE i.org_id = $1 GROUP BY c.category_id, c.name ORDER BY sum(i.quantity * i.unit_price) DESC, c.name LIMIT 10`,
  top_customers_by_orders: `SELECT c.name AS customer, count(*)::integer AS orders FROM orders o
    JOIN customers c USING (org_id, customer_id) WHERE o.org_id = $1
    GROUP BY c.customer_id, c.name ORDER BY count(*) DESC, c.name LIMIT 10`,
  product_units: `SELECT p.name AS product, sum(i.quantity)::integer AS units FROM order_items i
    JOIN products p USING (org_id, product_id) WHERE i.org_id = $1
    GROUP BY p.product_id, p.name ORDER BY sum(i.quantity) DESC, p.name LIMIT 10`,
  largest_orders: `SELECT o.order_id, o.ordered_at::text AS ordered_at, c.name AS customer,
    sum(i.quantity * i.unit_price)::text AS total FROM orders o
    JOIN customers c USING (org_id, customer_id) JOIN order_items i USING (org_id, order_id)
    WHERE o.org_id = $1 GROUP BY o.order_id, o.ordered_at, c.name
    ORDER BY sum(i.quantity * i.unit_price) DESC, o.order_id LIMIT 10`,
};

const flatMonthly = `SELECT to_char(ordered_at, 'YYYY-MM') AS month,
  sum(quantity * unit_price)::text AS revenue FROM staging.flat_sales
  WHERE org_id = $1 GROUP BY 1 ORDER BY 1 LIMIT 24`;
const flatTopProducts = `SELECT product_name AS product, sum(quantity)::integer AS units,
  sum(quantity * unit_price)::text AS revenue FROM staging.flat_sales
  WHERE org_id = $1 GROUP BY product_name ORDER BY sum(quantity * unit_price) DESC, product_name LIMIT 10`;
const flatCities = `SELECT customer_id, count(DISTINCT customer_city)::integer AS city_count,
  string_agg(DISTINCT customer_city, ', ' ORDER BY customer_city) AS cities
  FROM staging.flat_sales WHERE org_id = $1 GROUP BY customer_id ORDER BY customer_id LIMIT 10`;
const normalizedCities = `SELECT customer_id, 1 AS city_count, city AS cities
  FROM customers WHERE org_id = $1 ORDER BY customer_id LIMIT 10`;

export const comparisonSql = {
  monthly_revenue: { flat: flatMonthly, normalized: businessSql.monthly_revenue,
    explanation: 'The flat query misses products stored together in extra_products. Splitting those cells gives each sale its own row.' },
  top_products: { flat: flatTopProducts, normalized: businessSql.top_products,
    explanation: 'Products buried in extra_products disappear from the flat query. The order_items table counts them.' },
  customer_cities: { flat: flatCities, normalized: normalizedCities,
    explanation: 'The flat import repeats customer city and contains a conflicting city for one customer. The customers table stores one canonical city.' },
} as const;

export async function querySales(connectionString: string, query: string, orgId: string): Promise<Record<string, unknown>[]> {
  const rows = await neon(connectionString).query(query, [orgId]);
  return rows as Record<string, unknown>[];
}

export async function describeSalesSchema(connectionString: string) {
  const query = `SELECT c.table_name, c.column_name, c.data_type, c.is_nullable,
      EXISTS (SELECT 1 FROM information_schema.key_column_usage k
        JOIN information_schema.table_constraints t ON t.constraint_name = k.constraint_name
          AND t.table_schema = k.table_schema AND t.table_name = k.table_name
        WHERE k.table_schema = c.table_schema AND k.table_name = c.table_name
          AND k.column_name = c.column_name AND t.constraint_type = 'PRIMARY KEY') AS primary_key
    FROM information_schema.columns c WHERE c.table_schema = 'public'
      AND c.table_name IN ('customers','categories','products','orders','order_items')
    ORDER BY c.table_name, c.ordinal_position`;
  return neon(connectionString).query(query, []) as Promise<Record<string, unknown>[]>;
}

export async function describeSalesConstraints(connectionString: string) {
  const query = `SELECT c.relname AS table_name, con.conname AS constraint_name,
      CASE con.contype WHEN 'p' THEN 'PRIMARY KEY' WHEN 'f' THEN 'FOREIGN KEY'
        WHEN 'u' THEN 'UNIQUE' WHEN 'c' THEN 'CHECK' END AS kind,
      pg_get_constraintdef(con.oid) AS definition
    FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public'
      AND c.relname IN ('customers','categories','products','orders','order_items')
    ORDER BY c.relname, con.conname`;
  return neon(connectionString).query(query, []) as Promise<Record<string, unknown>[]>;
}
