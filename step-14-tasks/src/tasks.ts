import { z } from 'zod';
import { forTenant } from './db';
import { getSalesReport, startReport } from './reports';
import { resolveEnvelope, tenantEnvelope, type TenantContext } from './tenant';
import { ORG_CLAIM } from './auth';
import { userState } from './user-state-client';

const extension = 'io.modelcontextprotocol/tasks';
const taskInput = z.object({ year: z.number().int().min(2000).max(2100),
  endYear: z.number().int().min(2000).max(2100).optional() }).strict()
  .refine((v) => (v.endYear ?? v.year) >= v.year && (v.endYear ?? v.year) <= v.year + 2,
    'Choose one to three consecutive years.');
const idInput = z.object({ taskId: z.uuid() }).strict();
const answerInput = z.object({ taskId: z.uuid(), inputResponses: z.record(z.string(), z.unknown()) }).strict();
type Rpc = { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: Record<string, unknown> };

export function hasTasks(request: Rpc): boolean {
  const meta = request.params?._meta as Record<string, unknown> | undefined;
  const caps = meta?.['io.modelcontextprotocol/clientCapabilities'] as Record<string, unknown> | undefined;
  const extensions = caps?.extensions as Record<string, unknown> | undefined;
  return !!extensions && Object.hasOwn(extensions, extension);
}

function result(id: Rpc['id'], value: Record<string, unknown>) {
  return Response.json({ jsonrpc: '2.0', id, result: value }, { headers: { 'cache-control': 'no-store' } });
}
function error(id: Rpc['id'], code: number, message: string) {
  return Response.json({ jsonrpc: '2.0', id, error: { code, message } }, { headers: { 'cache-control': 'no-store' } });
}

async function ownedTask(bindings: Env, ctx: TenantContext, taskId: string) {
  const report = await getSalesReport(bindings, ctx, taskId);
  return report?.taskMode ? report : null;
}

export function taskState(report: NonNullable<Awaited<ReturnType<typeof getSalesReport>>>) {
  const base = { taskId: report.reportId, statusMessage: report.reason ?? report.phase,
    createdAt: new Date(report.createdAt).toISOString(), lastUpdatedAt: new Date(report.updatedAt).toISOString(),
    ttlMs: 7 * 24 * 60 * 60 * 1000, pollIntervalMs: 5000 };
  if (report.state === 'cancelled') return { ...base, status: 'cancelled' };
  if (report.state === 'input_required') return { ...base, status: 'input_required', inputRequests: {
    'large-report-confirmation': { method: 'elicitation/create', params: { mode: 'form',
      message: `This report covers ${report.year} through ${report.endYear} (${(report.endYear - report.year + 1) * 12} months). Confirm before it runs.`,
      requestedSchema: { type: 'object', properties: { confirm: { type: 'boolean', title: 'Run this report' } },
        required: ['confirm'], additionalProperties: false } } },
  } };
  if (report.state === 'published') return { ...base, status: 'completed', result: {
    resultType: 'complete', content: [{ type: 'text', text: `Sales report ${report.reportId} completed for ${report.year}–${report.endYear}.` }],
    structuredContent: { reportId: report.reportId, year: report.year, endYear: report.endYear,
      monthly: report.monthly, topProducts: report.topProducts, topCustomers: report.topCustomers },
  } };
  if (report.state === 'refused') return { ...base, status: 'completed', result: {
    resultType: 'complete', isError: true, content: [{ type: 'text', text: report.reason ?? 'Report could not finish.' }],
  } };
  if (report.workflowStatus === 'errored') return { ...base, status: 'failed', error: {
    code: -32603, message: report.workflowError ?? 'The report Workflow failed.' } };
  return { ...base, status: 'working' };
}

export async function handleTaskRpc(request: Rpc, bindings: Env, ctx: TenantContext): Promise<Response | null> {
  const isStart = request.method === 'tools/call' && request.params?.name === 'generate_sales_report';
  if (!isStart && !['tasks/get', 'tasks/update', 'tasks/cancel'].includes(request.method)) return null;
  // Let the registered tool provide the one-year fallback to clients without Tasks.
  if (isStart && !hasTasks(request)) return null;
  if (request.id === undefined) return error(null, -32600, 'A request ID is required.');
  if (!hasTasks(request)) return error(request.id, -32021, 'The client must declare io.modelcontextprotocol/tasks.');
  if (isStart) {
    const parsed = taskInput.safeParse(request.params?.arguments);
    if (!parsed.success) return error(request.id, -32602, 'Use a valid year and an optional endYear within three years.');
    try {
      const limit = await userState(bindings, ctx).consumeWrite();
      if (!limit.allowed) return error(request.id, -32000, `Write limit reached. Retry in ${limit.retryAfterSeconds} seconds.`);
      const { reportId } = await startReport(bindings, ctx, parsed.data.year, parsed.data.endYear ?? parsed.data.year, true);
      const report = await ownedTask(bindings, ctx, reportId);
      if (!report) return error(request.id, -32603, 'The report started but its task could not be read.');
      return result(request.id, { resultType: 'task', ...taskState(report) });
    } catch { return error(request.id, -32603, 'Could not start the sales report. Check its Workflow and database settings.'); }
  }
  const { _meta: _meta, ...argumentsOnly } = request.params ?? {};
  const parsed = request.method === 'tasks/update' ? answerInput.safeParse(argumentsOnly) : idInput.safeParse(argumentsOnly);
  if (!parsed.success) return error(request.id, -32602, 'A valid taskId and task arguments are required.');
  const taskId = parsed.data.taskId;
  try {
    const report = await ownedTask(bindings, ctx, taskId);
    if (!report) return error(request.id, -32602, 'Task not found for this user and company.');
    if (request.method === 'tasks/get') return result(request.id, { resultType: 'complete', ...taskState(report) });
    if (request.method === 'tasks/cancel') {
      if (!['published', 'refused', 'cancelled'].includes(report.state)) {
        const changed = await forTenant(bindings, ctx, (db) => db.query(
          `UPDATE reports SET state = 'cancelled', phase = 'cancelled', reason = 'Cancelled by the starter.', updated_at = now()
           WHERE org_id = $1 AND report_id = $2 AND user_id = $3 AND state IN ('running', 'input_required')`,
          [ctx.orgId, taskId, ctx.userId]));
        if (changed.rowCount === 1) {
          const instance = await bindings.SALES_REPORT.get(taskId);
          await instance.terminate();
        }
      }
      return result(request.id, { resultType: 'complete' });
    }
    const answer = (parsed.data as z.infer<typeof answerInput>).inputResponses['large-report-confirmation'];
    if (report.state !== 'input_required' || answer === undefined) return result(request.id, { resultType: 'complete' });
    const current = await resolveEnvelope(bindings, tenantEnvelope(ctx, crypto.randomUUID()));
    if (!current) {
      await forTenant(bindings, ctx, (db) => db.query(
        `UPDATE reports SET state = 'cancelled', phase = 'stopped', reason = 'Starter lost company membership.', updated_at = now()
         WHERE org_id = $1 AND report_id = $2 AND state = 'input_required'`, [ctx.orgId, taskId]));
      await (await bindings.SALES_REPORT.get(taskId)).terminate();
      return error(request.id, -32003, 'The report starter is no longer a company member. Task cancelled.');
    }
    const response = z.object({ action: z.enum(['accept', 'decline', 'cancel']),
      content: z.object({ confirm: z.boolean() }).strict().optional() }).strict().safeParse(answer);
    if (!response.success) return error(request.id, -32602, 'Invalid confirmation response.');
    await (await bindings.SALES_REPORT.get(taskId)).sendEvent({ type: 'report-confirmation',
      payload: { confirmed: response.data.action === 'accept' && response.data.content?.confirm === true,
        envelope: tenantEnvelope(current, crypto.randomUUID()) } });
    return result(request.id, { resultType: 'complete' });
  } catch { return error(request.id, -32603, 'Could not process the task. Try again shortly.'); }
}

// A removed member cannot make ordinary MCP calls. A verified token may only
// cancel that person's waiting task; it cannot reveal the task or resume it.
export async function cancelRevokedTaskUpdate(request: Rpc, bindings: Env, claims: Record<string, unknown>): Promise<Response | null> {
  if (request.method !== 'tasks/update') return null;
  if (request.id === undefined) return error(null, -32600, 'A request ID is required.');
  const orgId = claims[ORG_CLAIM];
  const userId = claims.sub;
  const { _meta: _meta, ...params } = request.params ?? {};
  const parsed = answerInput.safeParse(params);
  if (typeof orgId !== 'string' || typeof userId !== 'string' || !parsed.success) return null;
  const route = await bindings.AUTH_DB.prepare('SELECT tier, database_binding FROM tenants WHERE org_id = ?')
    .bind(orgId).first<{ tier: TenantContext['tier']; database_binding: TenantContext['databaseBinding'] }>();
  if (!route) return null;
  const ctx: TenantContext = { orgId, userId, role: '', tier: route.tier, databaseBinding: route.database_binding };
  const found = await forTenant(bindings, ctx, (db) => db.query<{ state: string }>(
    `SELECT state FROM reports WHERE org_id = $1 AND report_id = $2 AND user_id = $3
     AND task_mode = true`, [orgId, parsed.data.taskId, userId]));
  if (found.rows[0]?.state !== 'input_required') return error(request.id, -32003, 'Company membership is no longer active.');
  await forTenant(bindings, ctx, (db) => db.query(
    `UPDATE reports SET state = 'cancelled', phase = 'stopped', reason = 'Starter lost company membership.', updated_at = now()
     WHERE org_id = $1 AND report_id = $2 AND user_id = $3 AND state = 'input_required'`,
    [orgId, parsed.data.taskId, userId]));
  await (await bindings.SALES_REPORT.get(parsed.data.taskId)).terminate();
  return error(request.id, -32003, 'Company membership was removed. The waiting task was cancelled.');
}

export async function addTaskCapability(response: Response): Promise<Response> {
  if (!response.headers.get('content-type')?.includes('application/json')) return response;
  const body = await response.clone().json() as { result?: { capabilities?: { extensions?: Record<string, unknown> } } };
  if (!body.result?.capabilities) return response;
  body.result.capabilities.extensions = { ...body.result.capabilities.extensions, [extension]: {} };
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  return Response.json(body, { status: response.status, headers });
}
