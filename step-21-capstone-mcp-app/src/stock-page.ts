import { z } from 'zod';

export const stockPage = z.object({
  rows: z.array(z.object({
    sku: z.string(),
    name: z.string(),
    onHand: z.number().int(),
    reorderPoint: z.number().int().nonnegative(),
  })),
  nextCursor: z.nullable(z.string()),
  query: z.object({ afterSku: z.string().optional(), limit: z.number().int().min(1).max(25) }),
});
