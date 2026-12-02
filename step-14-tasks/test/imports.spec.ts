import { expect, it } from 'vitest';
import { batchesForImport, parseCsv, startImport } from '../src/imports';
import type { TenantContext } from '../src/tenant';

it('parses quoted CSV fields and rejects a wrong header', () => {
  expect(parseCsv('customer_id,ordered_at,product_id,quantity\n"C,1",2026-12-01,P1,2\n'))
    .toEqual([['C,1', '2026-12-01', 'P1', '2']]);
  expect(() => parseCsv('org_id,ordered_at,product_id,quantity\na,2026-12-01,P1,2'))
    .toThrow(/header/);
});

it('puts every row in one tenant-bound batch exactly once', () => {
  const ctx: TenantContext = { orgId: 'alpha', userId: 'user-1', role: 'member',
    tier: 'shared', databaseBinding: 'HYPERDRIVE' };
  const rows = Array.from({ length: 101 }, () => ['C1', '2026-12-01', 'P1', '1']);
  const batches = batchesForImport(ctx, crypto.randomUUID(), rows);
  expect(batches.map((batch) => batch.rows.length)).toEqual([50, 50, 1]);
  expect(batches.flatMap((batch) => batch.rows.map((row) => row.rowNo)))
    .toEqual(Array.from({ length: 101 }, (_, index) => index + 1));
  expect(batches.every((batch) => batch.envelope.orgId === 'alpha' && batch.envelope.userId === 'user-1'))
    .toBe(true);
});

it('refuses a role without import rights before touching the database', async () => {
  const viewer: TenantContext = { orgId: 'alpha', userId: 'user-1', role: 'viewer',
    tier: 'shared', databaseBinding: 'HYPERDRIVE' };
  await expect(startImport({} as Env, viewer,
    'customer_id,ordered_at,product_id,quantity\nC1,2026-12-01,P1,1'))
    .rejects.toThrow(/role/);
});
