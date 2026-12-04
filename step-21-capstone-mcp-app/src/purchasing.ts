import { z } from 'zod';
import type { Db } from './db';
import type { TenantContext } from './tenant';

export const code = z.string().trim().min(1).max(48);
export const orderInput = z.strictObject({ orderId: z.uuid() });
export const draftInput = z.strictObject({
  supplier: code,
  lines: z.array(z.strictObject({ sku: code, quantity: z.number().int().min(1).max(10000) })).min(1).max(25)
    .refine((lines) => new Set(lines.map((line) => line.sku)).size === lines.length, 'Use each SKU once.'),
});

export class InventoryError extends Error {}

export async function catalog(db: Db, org: string, query: string) {
  const { rows: suppliers } = await db.query<{ code: string; name: string }>(
    'SELECT supplier_code AS code,name FROM suppliers WHERE org_id=$1 ORDER BY name,supplier_code LIMIT 50', [org]);
  const { rows: products } = await db.query<{ supplier: string; sku: string; name: string; price: number }>(`
    SELECT c.supplier_code AS supplier, p.sku,p.name,c.price_minor AS price
    FROM supplier_catalog c JOIN products p USING (org_id,sku)
    JOIN suppliers s USING (org_id,supplier_code)
    WHERE c.org_id=$1 AND ($2='' OR strpos(lower(p.sku),lower($2))>0 OR strpos(lower(p.name),lower($2))>0
      OR lower(c.supplier_code)=lower($2) OR strpos(lower(s.name),lower($2))>0)
    ORDER BY c.supplier_code,p.sku LIMIT 100`, [org, query]);
  return { suppliers, products };
}

export async function orderView(db: Db, org: string, id: string) {
  const { rows: [order] } = await db.query<{
    id: string; supplier: string; status: string; reminderAt: Date | null;
  }>(`SELECT o.order_id AS id,s.name AS supplier,o.status,o.reminder_at AS "reminderAt"
      FROM purchase_orders o JOIN suppliers s USING (org_id,supplier_code)
      WHERE org_id=$1 AND order_id=$2`, [org, id]);
  if (!order) throw new InventoryError('Purchase order not found.');
  const { rows: lines } = await db.query<{ sku: string; name: string; quantity: number; price: number }>(
    `SELECT p.sku,p.name,l.quantity,l.price_minor AS price FROM purchase_order_lines l
     JOIN products p USING (org_id,sku) WHERE l.org_id=$1 AND l.order_id=$2 ORDER BY p.sku`, [org,id]);
  return { ...order, reminderAt: order.reminderAt?.toISOString() ?? null, lines,
    total: lines.reduce((sum, line) => sum + line.price * line.quantity, 0) };
}

export async function draft(db: Db, actor: TenantContext, input: z.output<typeof draftInput>) {
  const id = crypto.randomUUID();
  const { rows: prices } = await db.query<{ sku: string; price_minor: number }>(
    'SELECT sku,price_minor FROM supplier_catalog WHERE org_id=$1 AND supplier_code=$2 AND sku=ANY($3::text[])',
    [actor.orgId, input.supplier, input.lines.map(({ sku }) => sku)]);
  if (prices.length !== input.lines.length) throw new InventoryError('Choose items carried by the selected supplier.');
  await db.query('INSERT INTO purchase_orders (org_id,order_id,supplier_code,buyer_id) VALUES ($1,$2,$3,$4)',
    [actor.orgId,id,input.supplier,actor.userId]);
  const bySku = new Map(prices.map((row) => [row.sku,row.price_minor]));
  for (const { sku, quantity } of input.lines) {
    await db.query('INSERT INTO purchase_order_lines (org_id,order_id,sku,quantity,price_minor) VALUES ($1,$2,$3,$4,$5)',
      [actor.orgId,id,sku,quantity,bySku.get(sku)]);
  }
  return orderView(db, actor.orgId, id);
}

export async function receive(db: Db, actor: TenantContext, orderId: string) {
  const { rowCount } = await db.query(`
    UPDATE purchase_orders SET status='received' WHERE org_id=$1 AND order_id=$2 AND status='approved'`, [actor.orgId,orderId]);
  const order = await orderView(db, actor.orgId, orderId);
  if (!rowCount && order.status !== 'received') throw new InventoryError('Only approved orders can be received.');
  if (rowCount) {
    for (const line of order.lines) {
      await db.query(`INSERT INTO stock_movements (org_id,movement_id,sku,quantity_delta,purchase_order_id)
        VALUES ($1,$2,$3,$4,$5)`, [actor.orgId,crypto.randomUUID(),line.sku,line.quantity,orderId]);
    }
  }
  return order;
}

export async function kpis(db: Db, org: string) {
  const { rows: [stock] } = await db.query<{ low: number; out: number; products: number }>(`
    SELECT count(*)::int AS products, count(*) FILTER (WHERE on_hand <= reorder_point)::int AS low,
      count(*) FILTER (WHERE on_hand <= 0)::int AS out
    FROM (SELECT p.sku,p.reorder_point,coalesce(sum(m.quantity_delta),0) AS on_hand FROM products p
      LEFT JOIN stock_movements m USING (org_id,sku) WHERE p.org_id=$1 GROUP BY p.org_id,p.sku) stock`, [org]);
  const { rows: [orders] } = await db.query<{ open: number; value: string }>(`
    SELECT count(DISTINCT o.order_id)::int AS open,coalesce(sum(l.quantity::bigint*l.price_minor),0) AS value
    FROM purchase_orders o JOIN purchase_order_lines l USING (org_id,order_id)
    WHERE o.org_id=$1 AND o.status IN ('approval_pending','approved')`, [org]);
  return { ...stock, open: orders.open, value: Number(orders.value) };
}
