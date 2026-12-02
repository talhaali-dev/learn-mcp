import { z } from 'zod';
import { forTenant } from './db';
import { canWriteSales, resolveEnvelope, tenantEnvelope, tenantKey, tenantObjectName, type TenantContext, type TenantEnvelope } from './tenant';
import type { SalesEvent, SalesEventName } from './user-state';

export const eventName = z.enum(['order.created', 'sales.threshold_reached']);
export const subscriptionsInput = z.object({ names: z.array(eventName).max(2) }).strict();
export const recentInput = z.object({ limit: z.number().int().min(1).max(50).default(20),
  subscribedOnly: z.boolean().default(false) }).strict();
const pollInput = z.object({ name: eventName, arguments: z.object({}).strict().default({}),
  cursor: z.string().regex(/^\d+$/).max(20).nullable(), maxAgeMs: z.number().int().min(0).max(7 * 86400000).optional() }).strict();
export type EventMessage = { envelope: TenantEnvelope; event: SalesEvent };
type EventRow = { sequence: string; event_id: string; name: SalesEventName; occurred_at: string; data: Record<string, string> };

const descriptor = (name: SalesEventName, description: string, properties: Record<string, unknown>) => ({
  name, description, inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  payloadSchema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
  delivery: ['poll'],
});
export const eventTypes = [
  descriptor('order.created', 'An order was saved. Fetch the order before acting on it.', {
    orderId: { type: 'string' }, total: { type: 'string' }, customerName: { type: 'string' },
  }),
  descriptor('sales.threshold_reached', 'Monthly sales first crossed the company target. A sales report may be useful.', {
    month: { type: 'string' }, total: { type: 'string' }, threshold: { type: 'string' },
  }),
];

function occurrence(row: EventRow): SalesEvent {
  return { eventId: row.event_id, name: row.name, timestamp: new Date(row.occurred_at).toISOString(),
    data: row.data, cursor: row.sequence };
}

export async function recentEvents(bindings: Env, ctx: TenantContext, limit: number): Promise<SalesEvent[]> {
  return forTenant(bindings, ctx, async (db) => {
    const rows = await db.query<EventRow>(`SELECT sequence::text, event_id, name, occurred_at, data
      FROM sales_events WHERE org_id = $1 ORDER BY sequence DESC LIMIT $2`, [ctx.orgId, limit]);
    return rows.rows.map(occurrence);
  });
}

export async function pollEvents(bindings: Env, ctx: TenantContext, input: unknown) {
  const parsed = pollInput.parse(input);
  return forTenant(bindings, ctx, async (db) => {
    if (parsed.cursor === null) {
      const watermark = await db.query<{ sequence: string }>(
        'SELECT COALESCE(max(sequence), 0)::text AS sequence FROM sales_events WHERE org_id = $1', [ctx.orgId]);
      return { events: [], cursor: watermark.rows[0].sequence, truncated: false, hasMore: false, nextPollMs: 5000 };
    }
    const rows = await db.query<EventRow>(`SELECT sequence::text, event_id, name, occurred_at, data
      FROM sales_events WHERE org_id = $1 AND sequence > $2::bigint AND name = $3
      ORDER BY sequence LIMIT 51`, [ctx.orgId, parsed.cursor, parsed.name]);
    const batch = rows.rows.slice(0, 50);
    const floor = parsed.maxAgeMs === undefined ? 0 : Date.now() - parsed.maxAgeMs;
    const events = batch.filter((row) => new Date(row.occurred_at).getTime() >= floor).map(occurrence);
    return { events, cursor: batch.at(-1)?.sequence ?? parsed.cursor,
      truncated: events.length < batch.length, hasMore: rows.rows.length > 50,
      nextPollMs: rows.rows.length > 50 ? 1000 : 5000 };
  });
}

// An outbox row is committed with the order. Sending twice is safe: UserState deduplicates by eventId.
export async function dispatchPending(bindings: Env, ctx: TenantContext): Promise<void> {
  const pending = await forTenant(bindings, ctx, async (db) => {
    const rows = await db.query<EventRow>(`SELECT sequence::text, event_id, name, occurred_at, data
      FROM sales_events WHERE org_id = $1 AND dispatched_at IS NULL ORDER BY sequence LIMIT 100`, [ctx.orgId]);
    return rows.rows.map(occurrence);
  });
  for (const event of pending) {
    const envelope = tenantEnvelope(ctx, crypto.randomUUID());
    const current = await resolveEnvelope(bindings, envelope);
    if (!current || !canWriteSales(current)) {
      console.info({ event: 'event.dispatch.refused', company: tenantKey(ctx, 'audit'),
        actor: ctx.userId, requestId: envelope.requestId, reason: 'sales-write-permission-ended' });
      return;
    }
    await bindings.EVENT_DELIVERY.send({ envelope, event });
    const afterSend = await resolveEnvelope(bindings, envelope);
    if (!afterSend || !canWriteSales(afterSend)) return;
    await forTenant(bindings, ctx, (db) => db.query(
      'UPDATE sales_events SET dispatched_at = now() WHERE org_id = $1 AND event_id = $2 AND dispatched_at IS NULL',
      [ctx.orgId, event.eventId]));
  }
}

export async function deliverEvent(bindings: Env, message: EventMessage): Promise<void> {
  const envelope = z.strictObject({ orgId: z.string().min(1).max(128),
    userId: z.string().min(1).max(128), requestId: z.uuid() }).parse(message.envelope);
  const origin = await resolveEnvelope(bindings, envelope);
  if (!origin || !canWriteSales(origin)) {
    console.info({ event: 'event.delivery.refused', company: tenantKey(envelope, 'audit'),
      actor: envelope.userId, requestId: envelope.requestId, reason: 'sales-write-permission-ended' });
    return;
  }
  const event = message.event;
  if (!eventName.safeParse(event.name).success) return;
  const members = await bindings.AUTH_DB.prepare(
    'SELECT userId FROM member WHERE organizationId = ?').bind(origin.orgId).all<{ userId: string }>();
  for (const member of members.results) {
    const ctx = await resolveEnvelope(bindings, { ...envelope, userId: member.userId });
    if (!ctx) continue;
    const current = await resolveEnvelope(bindings, envelope);
    if (!current || !canWriteSales(current)) {
      console.info({ event: 'event.delivery.refused', company: tenantKey(origin, 'audit'),
        actor: origin.userId, requestId: envelope.requestId, reason: 'sales-write-permission-ended' });
      return;
    }
    await bindings.USER_STATE.get(bindings.USER_STATE.idFromName(tenantObjectName(ctx))).receiveEvent(event);
  }
}

type Rpc = { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: Record<string, unknown> };
const extension = 'io.modelcontextprotocol/events';
function reply(id: Rpc['id'], result: Record<string, unknown>) {
  return Response.json({ jsonrpc: '2.0', id, result }, { headers: { 'cache-control': 'no-store' } });
}
function rpcError(id: Rpc['id'], code: number, message: string) {
  return Response.json({ jsonrpc: '2.0', id, error: { code, message } }, { headers: { 'cache-control': 'no-store' } });
}
export async function handleEventRpc(request: Rpc, bindings: Env, ctx: TenantContext): Promise<Response | null> {
  if (!request.method.startsWith('events/')) return null;
  if (request.id === undefined) return rpcError(null, -32600, 'A request ID is required.');
  const meta = request.params?._meta as Record<string, unknown> | undefined;
  const caps = meta?.['io.modelcontextprotocol/clientCapabilities'] as { extensions?: Record<string, unknown> } | undefined;
  if (!caps?.extensions || !Object.hasOwn(caps.extensions, extension))
    return rpcError(request.id, -32021, 'The client must declare io.modelcontextprotocol/events.');
  if (request.method === 'events/list') return reply(request.id, { events: eventTypes });
  if (request.method === 'events/poll') {
    const { _meta: _ignored, ...args } = request.params ?? {};
    if (!pollInput.safeParse(args).success) return rpcError(request.id, -32602, 'Invalid event name, arguments or cursor.');
    try { return reply(request.id, await pollEvents(bindings, ctx, args)); }
    catch { return rpcError(request.id, -32603, 'Could not read events. Retry shortly.'); }
  }
  return rpcError(request.id, -32601, 'This Events delivery mode is not advertised by this server.');
}

export async function addEventCapability(response: Response): Promise<Response> {
  if (!response.headers.get('content-type')?.includes('application/json')) return response;
  const body = await response.clone().json() as { result?: { capabilities?: { extensions?: Record<string, unknown> } } };
  if (!body.result?.capabilities) return response;
  body.result.capabilities.extensions = { ...body.result.capabilities.extensions, [extension]: {} };
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  return Response.json(body, { status: response.status, headers });
}
