import { expect, it, vi } from 'vitest';
import { batchesForImport, consumeImport, parseCsv, startImport } from '../src/imports';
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

const { query, resolveEnvelope } = vi.hoisted(() => ({ query: vi.fn(), resolveEnvelope: vi.fn() }));
vi.mock('../src/db', () => ({
  forTenant: (_env: Env, _actor: TenantContext, run: (db: { query: typeof query }) => unknown) => run({ query }),
}));
vi.mock('../src/tenant', async (original) => ({
  ...await original<typeof import('../src/tenant')>(), resolveEnvelope,
}));

it.each([null, 'viewer'])('stops import writes when authority becomes %s mid-run', async (role) => {
  const ctx: TenantContext = { orgId: 'alpha', userId: 'user-1', role: 'member',
    tier: 'shared', databaseBinding: 'HYPERDRIVE' };
  const [message] = batchesForImport(ctx, crypto.randomUUID(), [['C1', '2026-12-01', 'P1', '1']]);
  resolveEnvelope.mockReset().mockResolvedValueOnce(ctx).mockResolvedValueOnce(role ? { ...ctx, role } : null);
  query.mockReset().mockResolvedValueOnce({ rowCount: 1, rows: [{ user_id: ctx.userId, state: 'running' }] })
    .mockResolvedValueOnce({ rowCount: 0 }).mockResolvedValueOnce({ rowCount: 1 });
  await consumeImport({} as Env, message);
  expect(resolveEnvelope).toHaveBeenCalledTimes(2);
  const statements = query.mock.calls.map(([sql]) => String(sql));
  expect(statements.some((sql) => sql.includes("state = 'refused'"))).toBe(true);
  expect(statements.some((sql) => sql.includes('INSERT INTO orders'))).toBe(false);
});

it('stops an admitted paid import before its next write after entitlement is lost', async () => {
  const ctx: TenantContext = { orgId: 'alpha', userId: 'user-1', role: 'member', tier: 'shared', databaseBinding: 'HYPERDRIVE' };
  const [message] = batchesForImport(ctx, crypto.randomUUID(), [['C1', '2026-12-01', 'P1', '1']],
    { plan: 'pro', revision: 0 });
  resolveEnvelope.mockReset().mockResolvedValue(ctx);
  query.mockReset().mockResolvedValueOnce({ rowCount: 1, rows: [{ user_id: ctx.userId, state: 'running' }] })
    .mockResolvedValueOnce({ rowCount: 0 }).mockResolvedValueOnce({ rowCount: 1 });
  await consumeImport({} as Env, message);
  expect(query).toHaveBeenLastCalledWith(expect.stringContaining('Company plan changed'), [ctx.orgId, message.importId]);
  expect(query).toHaveBeenCalledTimes(3);
});
