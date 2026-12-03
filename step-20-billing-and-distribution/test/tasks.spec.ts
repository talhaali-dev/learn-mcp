import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getReport, query, resolveEnvelope } = vi.hoisted(() => ({
  getReport: vi.fn(), query: vi.fn(), resolveEnvelope: vi.fn(),
}));
vi.mock('../src/reports', () => ({ getSalesReport: getReport }));
vi.mock('../src/db', () => ({ forTenant: (_bindings: unknown, _ctx: unknown, run: (db: unknown) => unknown) => run({ query }) }));
vi.mock('../src/tenant', async (original) => ({
  ...await original<typeof import('../src/tenant')>(), resolveEnvelope,
  tenantEnvelope: (ctx: { orgId: string; userId: string }, requestId: string) => ({ ...ctx, requestId }) }));
vi.mock('../src/user-state-client', () => ({ userState: () => ({ consumeWrite: vi.fn(async () => ({ allowed: true })) }) }));

import { handleTaskRpc, completeReportStart, taskState } from '../src/tasks';

const ctx = { orgId: 'company-a', userId: 'user-a', role: 'member', tier: 'shared', databaseBinding: 'HYPERDRIVE' } as const;
const taskId = '11111111-1111-4111-8111-111111111111';
const report = { reportId: taskId, year: 2025, endYear: 2026, state: 'running', phase: 'month 2/24',
  reason: null, taskMode: true, createdAt: new Date('2026-12-01T00:00:00Z'), updatedAt: new Date('2026-12-01T00:00:05Z'),
  monthly: [], topProducts: [], topCustomers: [], workflowStatus: 'running', workflowError: null };
const capabilities = { 'io.modelcontextprotocol/clientCapabilities': { extensions: { 'io.modelcontextprotocol/tasks': {} } } };
const instance = { terminate: vi.fn(), sendEvent: vi.fn() };
const bindings = { SALES_REPORT: { get: vi.fn(async () => instance) } } as unknown as Env;

function rpc(method: string, params: Record<string, unknown>) {
  return { jsonrpc: '2.0' as const, id: 1, method, params: { ...params, _meta: capabilities } };
}

describe('MCP report tasks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    query.mockResolvedValue({ rowCount: 1 });
    resolveEnvelope.mockResolvedValue(ctx);
    getReport.mockResolvedValue(report);
  });

  it('refuses a task ID belonging to another company or user', async () => {
    getReport.mockResolvedValue(null);
    for (const method of ['tasks/get', 'tasks/cancel']) {
      const response = await handleTaskRpc(rpc(method, { taskId }), bindings, ctx);
      expect((await response!.json() as { error: { code: number } }).error.code).toBe(-32602);
    }
    expect(instance.terminate).not.toHaveBeenCalled();
  });

  it('preserves cost confirmation and returns a task handle only after a report starts', async () => {
    const request = rpc('tools/call', { name: 'generate_sales_report', arguments: { year: 2025, endYear: 2026 } });
    expect(await handleTaskRpc(request, bindings, ctx)).toBeNull();
    const prompt = Response.json({ result: { resultType: 'input_required' } });
    expect(await completeReportStart(prompt, request, bindings, ctx)).toBe(prompt);
    expect(getReport).not.toHaveBeenCalled();
    const started = Response.json({ result: { resultType: 'complete', structuredContent: { reportId: taskId } } });
    const response = await completeReportStart(started, request, bindings, ctx);
    expect((await response.json() as { result: unknown }).result).toMatchObject({ resultType: 'task', taskId });
    expect(getReport).toHaveBeenCalledWith(bindings, ctx, taskId);
  });

  it('cancels the report row and terminates its Workflow', async () => {
    const response = await handleTaskRpc(rpc('tasks/cancel', { taskId }), bindings, ctx);
    expect((await response!.json() as { result: { resultType: string } }).result.resultType).toBe('complete');
    expect(query).toHaveBeenCalledWith(expect.stringContaining("state = 'cancelled'"), [ctx.orgId, taskId, ctx.userId]);
    expect(instance.terminate).toHaveBeenCalledOnce();
  });

  it('cancels a waiting task if the starter lost membership', async () => {
    getReport.mockResolvedValue({ ...report, state: 'input_required' });
    resolveEnvelope.mockResolvedValue(null);
    const response = await handleTaskRpc(rpc('tasks/update', { taskId,
      inputResponses: { 'large-report-confirmation': { action: 'accept', content: { confirm: true } } } }), bindings, ctx);
    expect((await response!.json() as { error: { code: number } }).error.code).toBe(-32003);
    expect(instance.terminate).toHaveBeenCalledOnce();
    expect(instance.sendEvent).not.toHaveBeenCalled();
  });

  it('shows the confirmation form and final tool result', () => {
    expect(taskState({ ...report, state: 'input_required' } as never)).toMatchObject({
      status: 'input_required', inputRequests: { 'large-report-confirmation': { method: 'elicitation/create' } },
    });
    expect(taskState({ ...report, state: 'published' } as never)).toMatchObject({
      status: 'completed', result: { structuredContent: { reportId: taskId } },
    });
  });

  it('passes a client without Tasks to the registered fallback tool', async () => {
    const response = await handleTaskRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'generate_sales_report', arguments: { year: 2025 } } }, bindings, ctx);
    expect(response).toBeNull();
    expect(getReport).not.toHaveBeenCalled();
  });
});
