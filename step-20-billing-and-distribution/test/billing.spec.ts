import { env } from 'cloudflare:workers';
import { Buffer } from 'node:buffer';
import { expect, it } from 'vitest';
import { beginCheckout, billingJobAllowed, stripeWebhook, verifyStripeSignature } from '../src/billing';
import type { TenantContext } from '../src/tenant';

const company: TenantContext = { orgId: 'billing-tenant', userId: 'billing-user', role: 'member',
  tier: 'shared', databaseBinding: 'HYPERDRIVE' };

it('blocks ordinary members from opening a checkout before a remote call', async () => {
  await expect(beginCheckout({} as Env, company, 'team')).rejects.toThrow(/owner or admin/);
});

it('serializes 20 competing reservations and isolates companies and UTC months', async () => {
  const first = env.COMPANY_USAGE.getByName('org:' + crypto.randomUUID());
  const second = env.COMPANY_USAGE.getByName('org:' + crypto.randomUUID());
  const date = new Date('2026-12-31T23:59:59Z');
  const replies = await Promise.all(Array.from({ length: 20 }, () => first.meter(7, 1, date)));
  expect(replies.filter(({ allowed }) => allowed)).toHaveLength(7);
  expect(await first.meter(7, 0, date)).toMatchObject({ used: 7, remaining: 0, allowed: true });
  expect(await second.meter(7, 0, date)).toMatchObject({ used: 0 });
  expect(await first.meter(7, 1, new Date('2027-01-01T00:00:00Z'))).toMatchObject({ used: 1, month: '2027-01' });
  expect(await first.meter(7, 1, date)).toMatchObject({ used: 2, month: '2027-01' });
});

it('authenticates the Stripe payload and timestamp before looking up any company', async () => {
  const payload = '{"livemode":false}';
  const secret = 'whsec_testFixture';
  const timestamp = Math.floor(Date.now() / 1000);
  const key = await crypto.subtle.importKey('raw', Buffer.from(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = Buffer.from(await crypto.subtle.sign('HMAC', key, Buffer.from(`${timestamp}.${payload}`))).toString('hex');
  const header = `t=${timestamp},v1=${'0'.repeat(64)},v1=${signature}`;
  expect(await verifyStripeSignature(payload, header, secret)).toBe(true);
  expect(await verifyStripeSignature(payload + ' ', header, secret)).toBe(false);
  expect(await verifyStripeSignature(payload, header, secret, (timestamp + 301) * 1000)).toBe(false);
  const response = await stripeWebhook(new Request('https://stockroom.example/billing/webhook', {
    method: 'POST', body: payload, headers: { 'stripe-signature': 'invalid' },
  }), { STRIPE_SECRET_KEY: 'sk_test_fixture', STRIPE_WEBHOOK_SECRET: secret,
    STRIPE_PRO_PRICE: 'price_fixturePro', STRIPE_TEAM_PRICE: 'price_fixtureTeam' } as Env);
  expect(response.status).toBe(400);
});

it('refuses previously paid work when the company no longer has a paid entitlement', async () => {
  expect(await billingJobAllowed({} as Env, company, { plan: 'team', revision: 0 })).toBe(false);
  expect(await billingJobAllowed({} as Env, company, { plan: 'free', revision: 0 })).toBe(true);
});
