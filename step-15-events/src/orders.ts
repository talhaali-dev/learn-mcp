import { z } from 'zod';
import type { Db } from './db';

const isoDate = z.iso.date();
export const listInput = z.object({
  from: isoDate.optional(), to: isoDate.optional(),
  customerId: z.string().min(1).max(100).optional(),
  productId: z.string().min(1).max(100).optional(),
  cursor: z.string().max(256).optional(),
  limit: z.number().int().min(1).max(50).default(20),
}).strict().refine((value) => !value.from || !value.to || value.from <= value.to, 'from must be on or before to');
export const summaryInput = z.object({ groupBy: z.enum(['month', 'product', 'customer']) }).strict();
export const createInput = z.object({
  customerId: z.string().min(1).max(100),
  orderedAt: isoDate,
  items: z.array(z.object({ productId: z.string().min(1).max(100), quantity: z.number().int().min(1).max(10000) }).strict()).min(1).max(50),
}).strict();

type Cursor = { orderedAt: string; orderId: string };
function decodeCursor(value: string | undefined): Cursor | undefined {
  if (!value) return undefined;
  try {
    const parsed: unknown = JSON.parse(atob(value));
    return z.object({ orderedAt: isoDate, orderId: z.string().min(1).max(100) }).parse(parsed);
  } catch { throw new Error('Invalid order cursor. Start without a cursor and retry.'); }
}

export async function listOrders(db: Db, orgId: string, input: z.infer<typeof listInput>) {
  const cursor = decodeCursor(input.cursor);
  const values: unknown[] = [orgId, input.from ?? null, input.to ?? null, input.customerId ?? null,
    input.productId ?? null, cursor?.orderedAt ?? null, cursor?.orderId ?? null, input.limit + 1];
  const { rows } = await db.query(`SELECT o.order_id, o.ordered_at::text AS ordered_at, c.name AS customer,
      COALESCE(sum(i.quantity * i.unit_price), 0)::text AS total
    FROM orders o JOIN customers c USING (org_id, customer_id)
      JOIN order_items i USING (org_id, order_id)
    WHERE o.org_id = $1 AND ($2::date IS NULL OR o.ordered_at >= $2)
      AND ($3::date IS NULL OR o.ordered_at <= $3)
      AND ($4::text IS NULL OR o.customer_id = $4)
      AND ($5::text IS NULL OR EXISTS (SELECT 1 FROM order_items pi
        WHERE pi.org_id = o.org_id AND pi.order_id = o.order_id AND pi.product_id = $5))
      AND ($6::date IS NULL OR (o.ordered_at, o.order_id) < ($6::date, $7::text))
    GROUP BY o.order_id, o.ordered_at, c.name
    ORDER BY o.ordered_at DESC, o.order_id DESC LIMIT $8`, values);
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  return { orders: page, nextCursor: rows.length > input.limit && last
    ? btoa(JSON.stringify({ orderedAt: last.ordered_at, orderId: last.order_id })) : null };
}

export async function salesSummary(db: Db, orgId: string, groupBy: z.infer<typeof summaryInput>['groupBy']) {
  const group = {
    month: { select: "to_char(o.ordered_at, 'YYYY-MM')", join: '', by: '1' },
    product: { select: 'p.name', join: 'JOIN products p USING (org_id, product_id)', by: 'p.product_id, p.name' },
    customer: { select: 'c.name', join: 'JOIN customers c USING (org_id, customer_id)', by: 'c.customer_id, c.name' },
  }[groupBy];
  const { rows } = await db.query(`SELECT ${group.select} AS label,
      count(DISTINCT o.order_id)::integer AS orders,
      sum(i.quantity)::integer AS units,
      sum(i.quantity * i.unit_price)::text AS revenue
    FROM orders o JOIN order_items i USING (org_id, order_id) ${group.join}
    WHERE o.org_id = $1 GROUP BY ${group.by} ORDER BY sum(i.quantity * i.unit_price) DESC, label LIMIT 24`, [orgId]);
  return { groupBy, rows };
}

export async function createOrder(db: Db, orgId: string, input: z.infer<typeof createInput>, retryOrderId?: string) {
  // A draft submission keeps its order ID across retries, including an uncertain network response.
  if (retryOrderId) {
    const existing = await db.query<{ ordered_at: string; item_count: number; total: string }>(
      `SELECT o.ordered_at::text AS ordered_at, count(i.line_no)::integer AS item_count,
        COALESCE(sum(i.quantity * i.unit_price), 0)::text AS total
       FROM orders o JOIN order_items i USING (org_id, order_id)
       WHERE o.org_id = $1 AND o.order_id = $2 GROUP BY o.ordered_at`, [orgId, retryOrderId]);
    if (existing.rowCount) return { orderId: retryOrderId, orderedAt: existing.rows[0].ordered_at,
      itemCount: existing.rows[0].item_count, total: existing.rows[0].total };
  }
  const customer = await db.query<{ name: string }>('SELECT name FROM customers WHERE org_id = $1 AND customer_id = $2', [orgId, input.customerId]);
  if (!customer.rowCount) throw new Error('Customer or product was not found.');
  const orderId = retryOrderId ?? `ORD-${crypto.randomUUID()}`;
  // Serialize event-producing writes per company so sequence order matches commit order and threshold crossings are not missed.
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`${orgId}:events`]);
  await db.query('INSERT INTO orders (org_id, order_id, customer_id, ordered_at) VALUES ($1, $2, $3, $4)',
    [orgId, orderId, input.customerId, input.orderedAt]);
  let total = 0;
  for (const [index, item] of input.items.entries()) {
    const product = await db.query<{ catalog_price: string }>(
      'SELECT catalog_price::text FROM products WHERE org_id = $1 AND product_id = $2', [orgId, item.productId]);
    if (!product.rowCount) throw new Error('Customer or product was not found.');
    const price = product.rows[0].catalog_price;
    await db.query(`INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
      VALUES ($1, $2, $3, $4, $5, $6)`, [orgId, orderId, index + 1, item.productId, item.quantity, price]);
    total += Number(price) * item.quantity;
  }
  const month = input.orderedAt.slice(0, 7);
  const amount = total.toFixed(2);
  await db.query(`INSERT INTO sales_events (org_id, event_id, name, data)
    VALUES ($1, $2, 'order.created', jsonb_build_object('orderId', $3::text, 'total', $4::text, 'customerName', $5::text))
    ON CONFLICT (org_id, event_id) DO NOTHING`, [orgId, `order.created:${orderId}`, orderId, amount, customer.rows[0].name]);
  const threshold = await db.query<{ sales_threshold: string }>(
    'SELECT sales_threshold::text FROM company_settings WHERE org_id = $1', [orgId]);
  const target = Number(threshold.rows[0]?.sales_threshold ?? '10000');
  if (target > 0) {
    const monthly = await db.query<{ total: string }>(`SELECT COALESCE(sum(i.quantity * i.unit_price), 0)::text AS total
      FROM orders o JOIN order_items i USING (org_id, order_id)
      WHERE o.org_id = $1 AND to_char(o.ordered_at, 'YYYY-MM') = $2`, [orgId, month]);
    const monthlyTotal = Number(monthly.rows[0].total);
    if (monthlyTotal - total < target && monthlyTotal >= target) {
      await db.query(`INSERT INTO sales_events (org_id, event_id, name, data)
        VALUES ($1, $2, 'sales.threshold_reached', jsonb_build_object('month', $3::text, 'total', $4::text, 'threshold', $5::text))
        ON CONFLICT (org_id, event_id) DO NOTHING`, [orgId, `sales.threshold_reached:${month}:${target}`, month, monthlyTotal.toFixed(2), target.toFixed(2)]);
    }
  }
  return { orderId, orderedAt: input.orderedAt, itemCount: input.items.length, total: amount };
}
