import { beginCheckout, BillingInputError, checkoutAvailable, meterCompany, paidPlan } from './billing';
import { ORG_CLAIM, type createAuth } from './auth';
import { isAdmin, resolveTenant } from './tenant';
import { escapeHtml, page } from './web-ui';

const plans = [
  ['free','Free','100 calls per month','For evaluating Stockroom with sample inventory.'],
  ['pro','Pro','2,000 calls per month','For recurring purchasing and stock checks.'],
  ['team','Team','10,000 calls per month','For teams processing larger purchasing workloads.'],
] as const;

async function billingSession(request: Request, auth: ReturnType<typeof createAuth>, env: Env) {
  const session = await auth.api.getSession({ headers:request.headers });
  if (!session) return null;
  const active = session.session.activeOrganizationId;
  const actor = await resolveTenant(env,{ [ORG_CLAIM]:active,sub:session.user.id });
  return { session,actor };
}

export async function billingPage(request: Request, auth: ReturnType<typeof createAuth>, env: Env) {
  const current = await billingSession(request,auth,env);
  const actor = current?.actor;
  const config = checkoutAvailable(env);
  if (current && (!actor || new URL(request.url).searchParams.get('company') === 'choose')) {
    const companies = await auth.api.listOrganizations({ headers:request.headers });
    return page({ title:'Choose a billing company',description:'Your plan and usage belong to one company.',
      body:companies.length ? `<form data-auth="select-billing-company"><label>Company<select name="organizationId" required>${companies
        .map(({ id,name }) => `<option value="${escapeHtml(id)}">${escapeHtml(name)}</option>`).join('')}</select></label>
        <button class="primary">Continue</button></form>` : '<p>Connect Stockroom in chat first to create your company.</p>' });
  }
  let usage;
  let companyName: string | undefined;
  try { usage = actor ? await meterCompany(env,actor,0) : null; }
  catch { return page({ title:'Billing unavailable',description:'We could not load your current plan.',body:'<a class="button" href="/billing">Retry</a>',status:503 }); }
  if (actor) {
    const organization = await env.AUTH_DB.prepare('SELECT name FROM organization WHERE id=?')
      .bind(actor.orgId).first<{ name:string }>();
    companyName = organization?.name;
  }
  const outcome = new URL(request.url).searchParams.get('checkout');
  const receipt = outcome === 'complete' ? '<p class="notice" data-state="success" role="status">If you completed checkout, your plan updates after Stockroom receives confirmation from Stripe.</p>'
    : outcome === 'cancelled' ? '<p class="notice" role="status">Checkout closed. You can resume your open checkout below.</p>' : '';
  const notice = !actor ? '<p class="notice">Sign in and select your company to manage its plan.</p>'
    : !isAdmin(actor) ? '<p class="notice">Only company managers can change plans.</p>'
      : !config ? '<p class="notice">Stripe test checkout is unavailable for this installation.</p>' : '';
  const cards = plans.map(([id,name,limit,description]) => {
    const selected = usage?.plan === id;
    let action = '';
    if (!actor && id !== 'free') action = '<a class="button" href="/sign-in?billing=1">Sign in</a>';
    if (actor && isAdmin(actor) && config && id !== 'free') action =
      `<form data-auth="billing-checkout"><input type="hidden" name="plan" value="${id}"><input type="hidden" name="expectedCompany" value="${escapeHtml(actor.orgId)}"><button class="${selected ? '' : 'primary'}">${selected ? 'Manage subscription' : 'Continue to Stripe'}</button></form>`;
    return `<article class="card plan" data-current="${selected}"><h2>${name}</h2>${selected ? '<span class="tag">Current plan</span>' : ''}<strong>${limit}</strong><p>${description}</p>${action}</article>`;
  }).join('');
  const summary = usage ? `<div class="card usage"><h2>${escapeHtml(companyName ?? 'Selected company')}</h2><p>${usage.used.toLocaleString('en-US')} of ${usage.limit.toLocaleString('en-US')} calls used this month</p>
    <progress value="${Math.min(usage.used,usage.limit)}" max="${usage.limit}" aria-label="Calls used"></progress><small>Resets monthly in UTC</small>
    <p><a href="/billing?company=choose">Choose another company</a></p></div>` : '';
  return page({ title:'Company plans',description:'Review your allowance and manage your subscription in Stripe test mode.',
    wide:true,body:`<p><a href="/">Back to dashboard</a></p>${receipt}${notice}${summary}<div class="group">${cards}</div><p class="muted">Stripe shows the configured test price before confirmation.</p>` });
}

export async function billingCheckout(request: Request, auth: ReturnType<typeof createAuth>, env: Env, origin: string) {
  if (request.method !== 'POST') return Response.json({ message:'Method not allowed.' },{ status:405 });
  if (request.headers.get('origin') !== origin) return Response.json({ message:'Open billing in Stockroom and try again.' },{ status:403 });
  const headers = { 'cache-control':'no-store' };
  try {
    const current = await billingSession(request,auth,env);
    if (!current?.actor || !isAdmin(current.actor)) return Response.json({ message:'Sign in as a company manager.' },{ status:403,headers });
    const payload: unknown = await request.json();
    if (typeof payload !== 'object' || !payload || !('expectedCompany' in payload) || payload.expectedCompany !== current.actor.orgId)
      return Response.json({ message:'Your active company changed. Refresh the plans page and try again.' },{ status:409,headers });
    const plan = paidPlan.safeParse('plan' in payload ? payload.plan : undefined);
    if (!plan.success) return Response.json({ message:'Choose Pro or Team.' },{ status:400,headers });
    return Response.json({ url:await beginCheckout(env,current.actor,plan.data) },{ headers });
  } catch (error) {
    return Response.json({ message:error instanceof BillingInputError ? error.message : 'Could not open Stripe. Try again shortly.' },{ status:503,headers });
  }
}
