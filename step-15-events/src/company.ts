import { z } from 'zod';
import type { Db } from './db';
import { tenantKey, type TenantContext } from './tenant';

export const settingsInput = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  fiscalYearStart: z.number().int().min(1).max(12),
  salesThreshold: z.number().min(0).max(999999999999.99),
}).strict();
export type Settings = z.infer<typeof settingsInput>;

export async function readSettings(db: Db, ctx: TenantContext): Promise<Settings> {
  const result = await db.query<{ currency: string; fiscal_year_start: number; sales_threshold: string }>(
    'SELECT currency, fiscal_year_start, sales_threshold::text FROM company_settings WHERE org_id = $1', [ctx.orgId]);
  const row = result.rows[0];
  return row ? { currency: row.currency, fiscalYearStart: row.fiscal_year_start, salesThreshold: Number(row.sales_threshold) }
    : { currency: 'USD', fiscalYearStart: 1, salesThreshold: 10000 };
}

export async function writeSettings(db: Db, ctx: TenantContext, input: Settings): Promise<Settings> {
  await db.query(`INSERT INTO company_settings (org_id, currency, fiscal_year_start, sales_threshold)
    VALUES ($1, $2, $3, $4) ON CONFLICT (org_id) DO UPDATE SET currency = EXCLUDED.currency,
    fiscal_year_start = EXCLUDED.fiscal_year_start, sales_threshold = EXCLUDED.sales_threshold`,
  [ctx.orgId, input.currency, input.fiscalYearStart, input.salesThreshold]);
  return input;
}

export async function getCachedSettings(bindings: Env, ctx: TenantContext, load: () => Promise<Settings>): Promise<Settings> {
  const key = tenantKey(ctx, 'settings');
  const cached = await bindings.SETTINGS_KV?.get(key, 'json');
  if (cached) return settingsInput.parse(cached);
  const value = await load();
  await bindings.SETTINGS_KV?.put(key, JSON.stringify(value), { expirationTtl: 60 });
  return value;
}
