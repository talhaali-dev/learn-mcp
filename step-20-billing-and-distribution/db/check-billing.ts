import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { billingDb, billingJobAllowed, beginCheckout, stripeWebhook } from '../src/billing';
import type { TenantContext } from '../src/tenant';

const connector = process.env.NEON_URL;
if (!connector || process.env.BILLING_TEST_BRANCH !== 'step-20')
  throw new Error('Use a disposable Step 20 connector URL and set BILLING_TEST_BRANCH=step-20.');
const suffix = crypto.randomUUID().replaceAll('-', '');
const ids = { session: `cs_test_${suffix}`, subscription: `sub_${suffix}`, customer: `cus_${suffix}` };
const actor = (orgId: string, role: string): TenantContext => ({
  orgId, userId: 'billing-check-owner', role, tier: 'shared', databaseBinding: 'HYPERDRIVE',
});
const companyA = actor('billing-check-a-' + suffix, 'owner');
const companyB = actor('billing-check-b-' + suffix, 'owner');
const bindings = {
  NEON_URL: connector, PUBLIC_URL: 'https://stockroom.example',
  STRIPE_SECRET_KEY: 'sk_test_probe', STRIPE_WEBHOOK_SECRET: 'whsec_probe',
  STRIPE_PRO_PRICE: 'price_probePro', STRIPE_TEAM_PRICE: 'price_probeTeam',
  AUTH_DB: { prepare: () => ({ bind: () => ({
    run: async () => undefined,
    first: async () => ({ role: 'owner', tier: 'shared', database_binding: 'HYPERDRIVE' }),
  }) }) },
} as unknown as Env;
const originalFetch = globalThis.fetch;
const now = Math.floor(Date.now() / 1000);
let status = 'active';
let price = bindings.STRIPE_PRO_PRICE;
let checkoutPosts = 0;
let reads = 0;
globalThis.fetch = async (input, options) => {
  const url = new URL(String(input));
  assert.equal(url.origin, 'https://api.stripe.com');
  // Cloudflare Workers throw on redirect: 'error', so Stripe calls must use 'manual'.
  assert.equal(options?.redirect, 'manual');
  if (url.pathname === '/v1/checkout/sessions' && options?.method === 'POST') {
    checkoutPosts++;
    const fields = new URLSearchParams(String(options.body));
    assert.equal(fields.get('line_items[0][price]'), bindings.STRIPE_PRO_PRICE);
    assert.equal(fields.get('allowed_payment_method_types[0]'), 'card');
    assert.equal(fields.has('payment_method_types[0]'), false);
    return Response.json({ id: ids.session, livemode: false, url: 'https://checkout.stripe.com/c/pay/' + ids.session });
  }
  reads++;
  if (url.pathname === '/v1/checkout/sessions/' + ids.session) return Response.json({
    ...ids, id: ids.session, livemode: false, status: 'complete', payment_status: 'paid',
  });
  assert.equal(url.pathname, '/v1/subscriptions/' + ids.subscription);
  return Response.json({ id: ids.subscription, livemode: false, status, customer: ids.customer,
    items: { has_more: false, data: [{ price: { id: price } }] } });
};

async function read(actor: TenantContext) {
  return billingDb(bindings, actor, async (db) => (await db.query(
    'SELECT plan, entitlement_revision FROM billing_accounts WHERE org_id=$1', [actor.orgId])).rows[0]);
}

async function deliver(number: number, time: number, type: string, id: string) {
  const body = JSON.stringify({ id: `evt_${suffix}${number}`, created: time, type, livemode: false,
    data: { object: { id, metadata: { orgId: companyB.orgId } } } });
  const signature = createHmac('sha256', bindings.STRIPE_WEBHOOK_SECRET!).update(`${now}.${body}`).digest('hex');
  const response = await stripeWebhook(new Request('https://stockroom.example/billing/webhook', {
    method: 'POST', body, headers: { 'stripe-signature': `t=${now},v1=${signature}` },
  }), bindings);
  assert.equal(response.status, 204, await response.text());
}
try {
  await billingDb(bindings, companyB, async (db) => {
    await db.query('INSERT INTO billing_accounts(org_id) VALUES ($1)', [companyB.orgId]);
  });
  await assert.rejects(beginCheckout(bindings, { ...companyA, role: 'member' }, 'pro'), /owner or admin/);
  const concurrent = await Promise.all([beginCheckout(bindings, companyA, 'pro'), beginCheckout(bindings, companyA, 'pro')]);
  assert.equal(checkoutPosts, 1);
  assert.equal(concurrent[0], concurrent[1]);
  assert.equal((await read(companyA)).plan, 'free');

  await billingDb(bindings, companyA, async (db) => {
    await db.query('UPDATE billing_checkouts SET expires_at=$2 WHERE org_id=$1', [companyA.orgId, now - 1]);
  });
  await assert.rejects(beginCheckout(bindings, companyA, 'pro'), /still processing/);
  assert.equal(checkoutPosts, 1, 'A delayed checkout webhook must not allow another subscription.');
  await deliver(1, now - 20, 'checkout.session.completed', ids.session);
  assert.equal((await read(companyA)).plan, 'pro');
  assert.equal((await read(companyB)).plan, 'free');
  const before = reads;
  await deliver(1, now - 20, 'checkout.session.completed', ids.session);
  assert.equal(reads, before, 'Duplicate receipt must avoid another Stripe read.');
  assert.equal(await billingJobAllowed(bindings, companyA, { plan: 'pro', revision: 0 }), true);

  status = 'canceled';
  await deliver(2, now - 10, 'customer.subscription.deleted', ids.subscription);
  assert.deepEqual(await read(companyA), { plan: 'free', entitlement_revision: 1 });
  assert.equal(await billingJobAllowed(bindings, companyA, { plan: 'pro', revision: 0 }), false);
  status = 'active';
  price = bindings.STRIPE_TEAM_PRICE;
  await deliver(3, now - 15, 'customer.subscription.updated', ids.subscription);
  assert.deepEqual(await read(companyA), { plan: 'free', entitlement_revision: 1 });
  assert.equal((await read(companyB)).plan, 'free');
  console.log('Live Neon billing checks passed: trusted routing, checkout races, duplicate and older events, and revocation after cancellation.');
} finally {
  globalThis.fetch = originalFetch;
}
