import { z } from 'zod';

export const pageInput = z.object({
  afterSku: z.string().min(1).max(48).optional(),
  limit: z.number().int().min(1).max(25).default(12),
}).strict();
