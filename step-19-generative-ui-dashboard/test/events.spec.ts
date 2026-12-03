import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { tenantObjectName } from '../src/tenant';
import type { SalesEvent } from '../src/user-state';
import { handleEventRpc } from '../src/events';
import type { TenantContext } from '../src/tenant';

function inbox(orgId: string, userId: string) {
  return env.USER_STATE.get(env.USER_STATE.idFromName(tenantObjectName({ orgId, userId })));
}

it('delivers a subscribed event once and keeps company inboxes isolated', async () => {
  const userId = crypto.randomUUID();
  const alpha = inbox(`alpha-${userId}`, userId);
  const beta = inbox(`beta-${userId}`, userId);
  const event: SalesEvent = { eventId: crypto.randomUUID(), name: 'order.created',
    timestamp: new Date().toISOString(), cursor: '1', data: { orderId: 'O1', total: '20.00', customerName: 'A' } };
  await alpha.setEventSubscriptions(['order.created']);
  expect(await alpha.receiveEvent(event)).toBe(true);
  expect(await alpha.receiveEvent(event)).toBe(false);
  expect(await beta.recentEvents()).toEqual([]);
  expect(await alpha.recentEvents()).toHaveLength(1);
});

it('does not deliver events outside the chosen names', async () => {
  const userId = crypto.randomUUID();
  const user = inbox(`filter-${userId}`, userId);
  await user.setEventSubscriptions(['sales.threshold_reached']);
  expect(await user.receiveEvent({ eventId: crypto.randomUUID(), name: 'order.created',
    timestamp: new Date().toISOString(), cursor: '2', data: { orderId: 'O2' } })).toBe(false);
  expect(await user.recentEvents()).toEqual([]);
});

it('lists only the poll mode that the server implements', async () => {
  const ctx: TenantContext = { orgId: 'test', userId: 'test', role: 'member', tier: 'shared', databaseBinding: 'HYPERDRIVE' };
  const response = await handleEventRpc({ jsonrpc: '2.0', id: 1, method: 'events/list', params: {
    _meta: { 'io.modelcontextprotocol/clientCapabilities': { extensions: { 'io.modelcontextprotocol/events': {} } } },
  } }, env, ctx);
  const body = await response?.json() as { result?: { events?: { delivery: string[] }[] } };
  expect(body.result?.events).toHaveLength(2);
  expect(body.result?.events?.every((event) => event.delivery.join() === 'poll')).toBe(true);
});
