import { Buffer } from 'node:buffer';
import { z } from 'zod';
import { forTenant, type Db } from './db';
import { isAdmin, resolveEnvelope, tenantEnvelope, tenantKey, type TenantContext } from './tenant';

export const planName = z.enum(['free', 'pro', 'team']);
export const paidPlan = z.enum(['pro', 'team']);
export type Plan = z.infer<typeof planName>;
export const entitlement = z.strictObject({ plan: planName, revision: z.number().int().nonnegative() });
export type Entitlement = z.infer<typeof entitlement>;
export const freeMonthlyLimit = 100;
export const reportUnits = (year: number, endYear = year) => 12 * (endYear - year + 1);
export const importUnits = (rows: number) => Math.max(1, Math.ceil(rows / 10));
const rank: Record<Plan, number> = { free: 0, pro: 1, team: 2 };
const lock = (db: Db, org: string) =>
  db.query("SELECT pg_advisory_xact_lock(hashtextextended('stockroom:billing:' || $1, 0))", [org]);

export function billingDb<T>(env: Env, actor: Pick<TenantContext, 'orgId'>, work: (db: Db) => Promise<T>) {
  // Both sales database tiers share one billing ledger and one tenant namespace.
  return forTenant(env, { orgId: actor.orgId, userId: '', role: '',
    tier: 'shared', databaseBinding: 'HYPERDRIVE' }, work);
}

type BillingPlan = Entitlement & { limit: number };
async function readPlan(db: Db, orgId: string): Promise<BillingPlan> {
  const { rows: [row] } = await db.query<BillingPlan>(`
    SELECT p.plan, p.monthly_limit AS "limit", COALESCE(a.entitlement_revision, 0) AS revision
    FROM billing_plans p LEFT JOIN billing_accounts a ON a.org_id=$1
    WHERE p.plan = COALESCE(a.plan, 'free')`, [orgId]);
  if (!row) throw new Error('Billing plans have not been migrated.');
  return row;
}
const freePlan: BillingPlan = { plan: 'free', limit: freeMonthlyLimit, revision: 0 };

export async function meterCompany(env: Env, actor: TenantContext, units: number) {
  const usage = env.COMPANY_USAGE.getByName(tenantKey(actor));
  const meter = async (plan: BillingPlan) => ({
    ...await usage.meter(plan.limit, units), plan: plan.plan, revision: plan.revision,
  });
  // An installation with Stripe disabled supports the free tier and still meters usage.
  if (!env.STRIPE_SECRET_KEY) return meter(freePlan);
  return billingDb(env, actor, async (db) => {
    await lock(db, actor.orgId);
    return meter(await readPlan(db, actor.orgId));
  });
}

export async function billingJobAllowed(env: Env, actor: TenantContext, permit?: Entitlement) {
  if (!permit) return true; // Jobs queued before Step 20 had no paid entitlement.
  const current = env.STRIPE_SECRET_KEY
    ? await billingDb(env, actor, (db) => readPlan(db, actor.orgId)) : freePlan;
  return current.revision === permit.revision && rank[current.plan] >= rank[permit.plan];
}

export function quotaMessage(origin: string, quota: Awaited<ReturnType<typeof meterCompany>>, units: number) {
  return `This action needs ${units} usage units. The ${quota.plan} plan has ${quota.remaining} of ${quota.limit} units left for ${quota.month} UTC. Ask to see your plan or upgrade. Billing help: ${new URL('/billing', origin).href}`;
}

function stripeKey(env: Env) {
  const key = env.STRIPE_SECRET_KEY;
  if (!key || !/^(?:sk|rk)_test_[a-zA-Z0-9]+$/.test(key)) throw new Error('A Stripe test key is required.');
  return key;
}

function priceMap(env: Env) {
  const pro = env.STRIPE_PRO_PRICE;
  const team = env.STRIPE_TEAM_PRICE;
  if (!pro || !team || !/^price_[a-zA-Z0-9]+$/.test(pro) || !/^price_[a-zA-Z0-9]+$/.test(team) || pro === team)
    throw new Error('Configure distinct Stripe test prices for Pro and Team.');
  return { pro, team };
}

export function checkoutAvailable(env: Env) {
  try {
    stripeKey(env);
    priceMap(env);
    return !!env.STRIPE_WEBHOOK_SECRET?.startsWith('whsec_');
  } catch { return false; }
}

async function stripe<T>(env: Env, path: string, schema: z.ZodType<T>, body?: URLSearchParams, idempotency?: string) {
  const response = await fetch('https://api.stripe.com/v1/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      authorization: 'Bearer ' + stripeKey(env),
      'Stripe-Version': '2026-11-18.endive',
      ...(idempotency ? { 'Idempotency-Key': idempotency } : {}),
    },
    body,
    // Workers reject redirect: 'error'. Manual keeps credentials from following redirects; non-2xx is rejected below.
    redirect: 'manual',
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error('Stripe request failed.');
  return schema.parse(await response.json());
}

const externalUrl = z.url({ protocol: /^https$/, hostname: /^(checkout|billing)\.stripe\.com$/ })
  .refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password && !url.port;
  });
const sessionId = z.string().regex(/^cs_test_[a-zA-Z0-9]+$/);
const subscriptionId = z.string().regex(/^sub_[a-zA-Z0-9]+$/);
const customerId = z.string().regex(/^cus_[a-zA-Z0-9]+$/);
const urlResult = z.object({ url: externalUrl });
export class BillingInputError extends Error {}
export const checkoutRoleMessage = 'Only a current company owner or admin can manage billing.';

export async function beginCheckout(env: Env, actor: TenantContext, target: z.infer<typeof paidPlan>) {
  if (!isAdmin(actor)) throw new BillingInputError(checkoutRoleMessage);
  if (!checkoutAvailable(env)) throw new BillingInputError('Stripe test billing is unavailable.');
  const current = await resolveEnvelope(env, tenantEnvelope(actor, crypto.randomUUID()));
  if (!current || !isAdmin(current)) throw new BillingInputError(checkoutRoleMessage);
  const origin = new URL('/billing', env.PUBLIC_URL).href;
  const attempt = await billingDb(env, current, async (db) => {
    await lock(db, current.orgId);
    await db.query('INSERT INTO billing_accounts (org_id) VALUES ($1) ON CONFLICT DO NOTHING', [current.orgId]);
    const { rows: [account] } = await db.query<{ stripe_customer_id: string | null; stripe_subscription_status: string | null }>(
      'SELECT stripe_customer_id, stripe_subscription_status FROM billing_accounts WHERE org_id=$1', [current.orgId]);
    const customer = account.stripe_customer_id;
    if (customer && account.stripe_subscription_status &&
      !['canceled', 'incomplete_expired'].includes(account.stripe_subscription_status)) return { portal: customer } as const;

    const now = Math.floor(Date.now() / 1000);
    const { rows: [pending] } = await db.query<{
      attempt_id: string; plan: 'pro' | 'team'; checkout_url: string | null; session_id: string | null; expires_at: string;
    }>('SELECT attempt_id, plan, checkout_url, session_id, expires_at FROM billing_checkouts WHERE org_id=$1 AND expires_at>0 ORDER BY expires_at DESC LIMIT 1',
    [current.orgId]);
    if (pending && Number(pending.expires_at) > now) {
      if (pending.plan !== target) throw new BillingInputError('Finish the open checkout or let it expire before choosing another plan.');
      return { id: pending.attempt_id, url: pending.checkout_url, customer } as const;
    }
    if (pending?.session_id) {
      const previous = await stripe(env, 'checkout/sessions/' + sessionId.parse(pending.session_id),
        z.object({ status: z.string(), livemode: z.literal(false) }));
      if (previous.status !== 'expired')
        throw new BillingInputError('Stripe is still processing the previous checkout. Check your plan before trying again.');
    }
    const id = crypto.randomUUID();
    await db.query(
      'INSERT INTO billing_checkouts (org_id, attempt_id, plan, expires_at) VALUES ($1,$2,$3,$4)',
      [current.orgId, id, target, now + 3600]);
    return { id, url: null, customer } as const;
  });
  if (attempt.portal) {
    const payer = await resolveEnvelope(env, tenantEnvelope(actor, crypto.randomUUID()));
    if (!payer || !isAdmin(payer)) throw new BillingInputError(checkoutRoleMessage);
    const portal = await stripe(env, 'billing_portal/sessions', urlResult,
      new URLSearchParams({ customer: attempt.portal, return_url: origin }));
    return portal.url;
  }
  if (attempt.url) return externalUrl.parse(attempt.url);

  return billingDb(env, current, async (db) => {
    await lock(db, current.orgId);
    const { rows: [checkout] } = await db.query<{ checkout_url: string | null; expires_at: string }>(
      'SELECT checkout_url, expires_at FROM billing_checkouts WHERE org_id=$1 AND attempt_id=$2', [current.orgId, attempt.id]);
    if (checkout.checkout_url) return externalUrl.parse(checkout.checkout_url);
    const payer = await resolveEnvelope(env, tenantEnvelope(actor, crypto.randomUUID()));
    if (!payer || !isAdmin(payer)) throw new BillingInputError(checkoutRoleMessage);
    const session = await stripe(env, 'checkout/sessions', urlResult.extend({ id: sessionId, livemode: z.literal(false) }),
      new URLSearchParams({ mode: 'subscription', 'allowed_payment_method_types[0]': 'card',
        'line_items[0][price]': priceMap(env)[target], 'line_items[0][quantity]': '1',
        success_url: origin, cancel_url: origin, expires_at: checkout.expires_at,
        ...(attempt.customer ? { customer: attempt.customer } : {}) }), 'stockroom-checkout-' + attempt.id);
    await db.query('UPDATE billing_checkouts SET session_id=$3, checkout_url=$4 WHERE org_id=$1 AND attempt_id=$2',
      [current.orgId, attempt.id, session.id, session.url]);
    return session.url;
  });
}

const eventSchema = z.object({
  id: z.string().regex(/^evt_[a-zA-Z0-9]+$/), created: z.number().int().nonnegative(), livemode: z.literal(false),
  type: z.string(), data: z.object({ object: z.object({ id: z.string() }) }),
});
const checkoutSchema = z.object({ id: sessionId, livemode: z.literal(false), status: z.string(), payment_status: z.string(),
  subscription: subscriptionId.nullable(), customer: customerId.nullable() });
const subscriptionSchema = z.object({
  id: subscriptionId, livemode: z.literal(false), customer: customerId, status: z.string(),
  items: z.object({ has_more: z.boolean(), data: z.array(z.object({ price: z.object({ id: z.string() }) })).max(100) }),
});

export async function verifyStripeSignature(raw: string, header: string | null, secret: string, now = Date.now()) {
  if (!header || header.length > 4096 || !secret.startsWith('whsec_')) return false;
  const fields = header.split(',').map((part) => part.trim().split('=', 2));
  const stamps = fields.filter(([name]) => name === 't').map(([, value]) => value);
  if (stamps.length !== 1 || !/^\d{1,12}$/.test(stamps[0]) || Math.abs(now / 1000 - Number(stamps[0])) > 300) return false;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const body = encoder.encode(stamps[0] + '.' + raw);
  for (const [name, signature] of fields) {
    if (name === 'v1' && /^[a-f0-9]{64}$/i.test(signature) &&
      await crypto.subtle.verify('HMAC', key, Buffer.from(signature, 'hex'), body)) return true;
  }
  return false;
}

// A subscription snapshot is fetched after the ledger lock, so deliveries with
// equal timestamps converge on Stripe's current state rather than delivery order.
export async function applyStripeEvent(env: Env, event: z.infer<typeof eventSchema>) {
  const id = event.data.object.id;
  const checkout = event.type === 'checkout.session.completed';
  if (checkout ? !sessionId.safeParse(id).success :
    !['customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted',
      'customer.subscription.paused', 'customer.subscription.resumed'].includes(event.type) || !subscriptionId.safeParse(id).success) return;

  const route = await billingDb(env, { orgId: '' }, async (db) =>
    (await db.query<{ org: string | null }>('SELECT billing_webhook_company($1,$2) AS org', [checkout ? 'session' : 'subscription', id])).rows[0].org);
  if (!route) return;
  await billingDb(env, { orgId: route }, async (db) => {
    await lock(db, route);
    const receipt = await db.query('INSERT INTO billing_events (org_id,event_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [route, event.id]);
    if (!receipt.rowCount) return;
    const { rows: [account] } = await db.query<{
      stripe_subscription_id: string | null; stripe_customer_id: string | null; stripe_event_time: string; plan: Plan;
      stripe_subscription_status: string | null;
    }>('SELECT stripe_subscription_id,stripe_customer_id,stripe_event_time,plan,stripe_subscription_status FROM billing_accounts WHERE org_id=$1', [route]);
    if (event.created < Number(account.stripe_event_time)) return;

    let subscription = id;
    let customer = account.stripe_customer_id;
    if (checkout) {
      const session = await stripe(env, 'checkout/sessions/' + id, checkoutSchema);
      if (session.id !== id || session.status !== 'complete' || !session.subscription || !session.customer ||
        !['paid', 'no_payment_required'].includes(session.payment_status)) return;
      subscription = session.subscription;
      customer = session.customer;
      if (account.stripe_customer_id && account.stripe_customer_id !== customer) return;
      if (account.stripe_subscription_id && account.stripe_subscription_id !== subscription &&
        !['canceled', 'incomplete_expired'].includes(account.stripe_subscription_status ?? '')) return;
    } else if (account.stripe_subscription_id !== id) return;

    const current = await stripe(env, 'subscriptions/' + subscription, subscriptionSchema);
    if (current.id !== subscription || current.customer !== customer) return;
    const prices = priceMap(env);
    const price = !current.items.has_more && current.items.data.length === 1 ? current.items.data[0].price.id : null;
    const plan: Plan = ['active', 'trialing'].includes(current.status)
      ? price === prices.team ? 'team' : price === prices.pro ? 'pro' : 'free'
      : 'free';
    await db.query(`UPDATE billing_accounts SET plan=$2, stripe_customer_id=$3, stripe_subscription_id=$4,
      stripe_event_time=$5, entitlement_revision=entitlement_revision+$6, stripe_subscription_status=$7 WHERE org_id=$1`,
    [route, plan, customer, subscription, event.created, rank[plan] < rank[account.plan] ? 1 : 0, current.status]);
    if (checkout) await db.query('UPDATE billing_checkouts SET expires_at=0 WHERE org_id=$1 AND session_id=$2', [route, id]);
  });
}

export async function stripeWebhook(request: Request, env: Env) {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (!checkoutAvailable(env)) return new Response('Billing unavailable', { status: 503 });
  const raw = await request.text();
  if (!await verifyStripeSignature(raw, request.headers.get('stripe-signature'), env.STRIPE_WEBHOOK_SECRET!))
    return new Response('Invalid signature', { status: 400 });
  let event: z.infer<typeof eventSchema>;
  try { event = eventSchema.parse(JSON.parse(raw)); }
  catch { return new Response('Invalid test event', { status: 400 }); }
  try {
    await applyStripeEvent(env, event);
    return new Response(null, { status: 204 });
  } catch {
    // A non-2xx response lets Stripe retry after transient errors. The event
    // receipt and account update are part of the same database transaction.
    return new Response('Billing update unavailable', { status: 503 });
  }
}
