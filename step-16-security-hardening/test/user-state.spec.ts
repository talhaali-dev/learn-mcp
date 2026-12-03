import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { tenantObjectName } from '../src/tenant';

function state(orgId: string, userId: string) {
  const name = tenantObjectName({ orgId, userId });
  return env.USER_STATE.get(env.USER_STATE.idFromName(name));
}

it('keeps drafts separate for the same user ID in two companies', async () => {
  const userId = crypto.randomUUID();
  const alpha = state(`alpha-${userId}`, userId);
  const beta = state(`beta-${userId}`, userId);
  expect(tenantObjectName({ orgId: `alpha-${userId}`, userId })).not.toBe(tenantObjectName({ orgId: `beta-${userId}`, userId }));
  await alpha.addToDraft({ customerId: 'C1', orderedAt: '2026-12-01', productId: 'P1', quantity: 2 });
  expect((await alpha.viewDraft())?.items).toHaveLength(1);
  expect(await beta.viewDraft()).toBeNull();
});

it('counts concurrent writes exactly and rejects the 21st', async () => {
  const userId = crypto.randomUUID();
  const user = state(`rate-${userId}`, userId);
  const results = await Promise.all(Array.from({ length: 21 }, () => user.consumeWrite()));
  expect(results.filter((result) => result.allowed)).toHaveLength(20);
  expect(results.filter((result) => !result.allowed)).toHaveLength(1);
  expect(results.at(-1)?.retryAfterSeconds).toBeGreaterThan(0);
});

it('builds a draft across calls and permits only one active submission', async () => {
  const userId = crypto.randomUUID();
  const user = state(`draft-${userId}`, userId);
  const line = { customerId: 'C1', orderedAt: '2026-12-01', productId: 'P1', quantity: 2 };
  await user.addToDraft(line);
  await user.addToDraft({ ...line, productId: 'P2' });
  expect((await user.viewDraft())?.items).toHaveLength(2);
  const first = await user.beginSubmission();
  expect(await user.viewDraft()).not.toBeNull();
  await user.finishSubmission(first.token, false);
  expect(await user.viewDraft()).not.toBeNull();
  const second = await user.beginSubmission();
  await user.finishSubmission(second.token, true);
  expect(await user.viewDraft()).toBeNull();
});

it('consumes a confirmation once even on concurrent retries and rejects expired state', async () => {
  const namespace = env.USER_STATE;
  const state = namespace.get(namespace.idFromName(tenantObjectName({ orgId: 'test-org', userId: crypto.randomUUID() })));
  const nonce = crypto.randomUUID();
  const expires = Date.now() + 60_000;
  const used = await Promise.all([state.consumeConfirmation(nonce, expires), state.consumeConfirmation(nonce, expires)]);
  expect(used.sort()).toEqual([false, true]);
  expect(await state.consumeConfirmation(crypto.randomUUID(), Date.now() - 1)).toBe(false);
});
