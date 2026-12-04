import type { Client } from 'pg';
import type { z } from 'zod';
import type { pageInput } from './stock-contract';
import type { stockPage } from './stock-page';

export async function listLowStock(
  db: Client,
  orgId: string,
  { afterSku, limit }: z.output<typeof pageInput>,
): Promise<z.output<typeof stockPage>> {
  const { rows } = await db.query<{
    sku: string;
    name: string;
    onHand: string;
    reorderPoint: number;
  }>(`
    SELECT p.sku, p.name, coalesce(sum(m.quantity_delta), 0) AS "onHand",
           p.reorder_point AS "reorderPoint"
    FROM products p
    LEFT JOIN stock_movements m ON (m.org_id, m.sku) = (p.org_id, p.sku)
    WHERE p.org_id = $1 AND ($2::text IS NULL OR p.sku > $2)
    GROUP BY p.org_id, p.sku
    HAVING coalesce(sum(m.quantity_delta), 0) <= p.reorder_point
    ORDER BY p.sku
    LIMIT $3
  `, [orgId, afterSku ?? null, limit + 1]);
  const page = rows.slice(0, limit);
  return {
    rows: page.map((row) => ({ ...row, onHand: Number(row.onHand) })),
    nextCursor: rows.length > limit ? page.at(-1)!.sku : null,
    query: afterSku === undefined ? { limit } : { afterSku, limit },
  };
}
