import { z } from 'zod';
import { ADMIN_SCOPE, SALES_SCOPE, WRITE_SCOPE } from './auth';
import { failure, untrustedDataNotice } from './security';
import { canWriteSales, isAdmin, tenantKey, type TenantContext } from './tenant';
import { traceOperation } from './telemetry';
import { meterCompany, quotaMessage } from './billing';
import { userState } from './user-state-client';

type Rpc = { id?: string | number | null; method: string; params?: Record<string, unknown> };
type Access = 'read' | 'write' | 'admin' | 'admin-read';
const tools = new Map<string, Access>([
  ['get_my_plan', 'read'], ['begin_plan_upgrade', 'admin'], ['get_billing_link', 'admin'],
  ['describe_schema', 'read'], ['answer_business_question', 'read'], ['compare_designs', 'read'],
  ['list_orders', 'read'], ['get_sales_summary', 'read'], ['get_sales_kpis', 'read'],
  ['get_sales_forecast', 'read'], ['get_import_status', 'read'],
  ['get_report_status', 'read'], ['show_report_task', 'read'], ['view_draft', 'read'],
  ['show_order_form', 'read'], ['list_my_companies', 'read'], ['get_company_settings', 'read'],
  ['get_company_playbook', 'read'], ['search_sales_policy', 'read'], ['find_products', 'read'],
  ['list_recent_events', 'read'], ['list_company_members', 'admin-read'],
  ['create_order', 'write'], ['bulk_import_orders', 'write'], ['start_sales_report', 'write'],
  ['generate_sales_report', 'write'], ['add_to_draft', 'write'], ['clear_draft', 'write'],
  ['submit_draft', 'write'], ['set_event_subscriptions', 'write'],
  ['approve_report', 'admin'], ['update_company_settings', 'admin'], ['update_company_playbook', 'admin'],
  ['invite_member', 'admin'], ['remove_member', 'admin'], ['add_policy_document', 'admin'],
  ['index_product_descriptions', 'admin'],
]);
// Billing controls remain usable at the limit. Costly jobs only reserve units after confirmation.
const separatelyMetered = new Set(['get_my_plan', 'begin_plan_upgrade', 'get_billing_link', 'bulk_import_orders', 'start_sales_report', 'generate_sales_report']);
const extensions = new Map<string, Access>([
  ['tasks/get', 'read'], ['tasks/update', 'write'], ['tasks/cancel', 'write'],
  ['events/list', 'read'], ['events/poll', 'read'],
]);
function requiredScopes(access: Access | undefined) {
  return [SALES_SCOPE,
    ...(access === 'write' || access === 'admin' ? [WRITE_SCOPE] : []),
    ...(access === 'admin' || access === 'admin-read' ? [ADMIN_SCOPE] : [])];
}

export function toolOAuthMetadata(name: string) {
  const access = tools.get(name);
  if (!access) throw new Error('Unknown tool authorization policy.');
  return { securitySchemes: [{ type: 'oauth2', scopes: requiredScopes(access) }] };
}

const maxBytes = 256 * 1024;
const outcomeSchema = z.object({ error: z.unknown().optional(), result: z.looseObject({
  isError: z.boolean().optional(),
  resultType: z.string().optional(),
  structuredContent: z.record(z.string(), z.unknown()).optional(),
}).optional() });

function reject(id: Rpc['id'], status: number, code: number, message: string, extraHeaders?: HeadersInit) {
  const headers = new Headers(extraHeaders);
  headers.set('cache-control', 'no-store');
  return Response.json({ jsonrpc: '2.0', id: id ?? null, error: { code, message } }, { status, headers });
}

// Bound the bytes read even when the caller omits Content-Length.
export async function readMcpRequest(request: Request): Promise<Request | Response> {
  const overflow = () => reject(null, 413, -32600, 'MCP request exceeds the 256 KiB limit.');
  if (Number(request.headers.get('content-length')) > maxBytes) return overflow();
  if (!request.body) return request;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > maxBytes) {
        await reader.cancel();
        return overflow();
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
    return new Request(request, { body: bytes.subarray(0, length) });
  } catch {
    return reject(null, 400, -32700, 'Could not read the MCP request.');
  } finally {
    reader.releaseLock();
  }
}

export async function handleProtectedRpc(
  rpc: Rpc, bindings: Env, actor: TenantContext, granted: string[], origin: string,
  next: () => Promise<Response>,
): Promise<Response> {
  if (rpc.id !== undefined && rpc.id !== null
    && !(typeof rpc.id === 'number' && Number.isFinite(rpc.id)) && typeof rpc.id !== 'string')
    return reject(null, 400, -32600, 'Invalid JSON-RPC request ID.');
  const isTool = rpc.method === 'tools/call';
  const tool = isTool && typeof rpc.params?.name === 'string' ? rpc.params.name : '';
  const access = isTool ? tools.get(tool) : extensions.get(rpc.method);
  const operation = access ? isTool ? tool : rpc.method : isTool ? 'unknown-tool' : undefined;
  const requestId = crypto.randomUUID();
  const started = performance.now();
  let outcome = 'error';
  let errorType: string | null = 'internal';

  const traced = await traceOperation(operation ? 'mcp.operation' : 'mcp.request', async (span) => {

    try {
      if (isTool && !access) {
        outcome = 'rejected';
        errorType = 'unknown-tool';
        return reject(rpc.id, 400, -32602, 'Unknown or unavailable tool.');
      }
      const admin = access === 'admin' || access === 'admin-read';
      const write = access === 'write' || access === 'admin';
      const required = requiredScopes(access);

      if (access && required.some((scope) => !granted.includes(scope))) {
        outcome = 'insufficient-scope';
        errorType = 'authorization';
        return reject(rpc.id, 403, -32003, 'Additional OAuth scopes are required for this operation.', {
          'www-authenticate': `Bearer error="insufficient_scope", error_description="Additional OAuth scopes are required for this operation", scope="${required.join(' ')}", resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
        });
      }
      if ((admin && !isAdmin(actor)) || (write && !canWriteSales(actor))) {
        outcome = 'forbidden';
        errorType = 'authorization';
        const message = admin ? '403 Forbidden: a current company admin is required.'
          : '403 Forbidden: your current company role cannot write sales data.';
        if (!isTool) return reject(rpc.id, 403, -32003, message);
        return Response.json({ jsonrpc: '2.0', id: rpc.id ?? null,
          result: { resultType: 'complete', ...failure(message) },
        }, { headers: { 'cache-control': 'no-store' } });
      }

      const state = userState(bindings, actor);
      for (const lane of write ? ['all', 'write'] as const : ['all'] as const) {
        const limit = await state.consumeWrite(lane);
        if (!limit.allowed) {
          outcome = 'rate-limited';
        errorType = 'rate-limit';
          return reject(rpc.id, 429, -32000, 'Rate limit reached. Retry shortly.', { 'retry-after': String(limit.retryAfterSeconds) });
        }
      }

      if (isTool && !separatelyMetered.has(tool)) {
        const quota = await meterCompany(bindings, actor, 1);
        if (!quota.allowed) {
          outcome = 'rejected';
          errorType = 'monthly-quota';
          return Response.json({ jsonrpc: '2.0', id: rpc.id ?? null, result: {
            resultType: 'complete', ...failure(quotaMessage(origin, quota, 1)),
            structuredContent: { plan: quota.plan, remaining: quota.remaining, billingUrl: new URL('/billing', origin).href },
          } }, { headers: { 'cache-control': 'no-store' } });
        }
      }

      const response = await next();
      if (!operation) {
        outcome = response.ok ? 'completed' : 'rejected';
        errorType = response.ok ? null : 'transport';
        return response;
      }
      if (!response.headers.get('content-type')?.includes('application/json')) {
        outcome = response.ok ? 'response-started' : 'rejected';
        errorType = response.ok ? null : 'transport';
        return response;
      }
      const body: unknown = await response.json();
      const parsed = outcomeSchema.safeParse(body);
      if (!parsed.success || !response.ok || parsed.data.error || parsed.data.result?.isError) outcome = 'rejected';
      else if (parsed.data.result?.resultType === 'input_required' || parsed.data.result?.structuredContent?.confirmationRequired)
        outcome = 'confirmation-required';
      else outcome = 'completed';
      errorType = outcome === 'rejected' ? 'tool-or-protocol' : null;
      const headers = new Headers(response.headers);
      headers.set('cache-control', 'no-store');
      headers.delete('content-length');
      const result = (body as { result?: { _meta?: Record<string, unknown>; content?: unknown[] } })?.result;
      const firstText = z.object({ type: z.literal('text'), text: z.string() }).safeParse(result?.content?.[0]);
      if (parsed.success && parsed.data.result?.isError && firstText.success
        && /^(Input validation error|Invalid arguments for tool)/.test(firstText.data.text) && result)
        result.content = [{ type: 'text', text: 'Invalid tool arguments. Check the required fields and bounds.' }];
      if (result && outcome === 'completed') {
        result._meta = { ...result._meta, 'stockroom.example/untrustedData': untrustedDataNotice };
        if (isTool && access === 'read' && result.content)
          result.content.push({ type: 'text', text: untrustedDataNotice });
      }
      return Response.json(body, { status: response.status, headers });
    } catch {
      return reject(rpc.id, 500, -32603, 'Could not process the request. Retry shortly.');
    } finally {
      span.setAttribute('stockroom.outcome', outcome);
      if (errorType && operation) span.setStatus({ code: 'error' });
      if (operation) console.info({
        event: 'mcp.operation', company: tenantKey(actor, 'audit'), actor: actor.userId,
        operation, requestId, durationMs: Math.round(performance.now() - started),
        time: new Date().toISOString(), outcome, errorType,
      });
    }
  }, operation ? { 'stockroom.operation': operation } : {}, { requestId });
  if (!operation) return traced;
  const headers = new Headers(traced.headers);
  headers.set('x-stockroom-request-id', requestId);
  return new Response(traced.body, { status: traced.status, statusText: traced.statusText, headers });
}
