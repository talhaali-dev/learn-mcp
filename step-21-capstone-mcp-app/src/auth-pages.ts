import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import type { createAuth } from "./auth";

import { escapeHtml, page } from './web-ui';
async function verifiedQuery(request: Request, auth: ReturnType<typeof createAuth>): Promise<URLSearchParams | null> {
  const params = new URL(request.url).searchParams;
  const signed = new Set(["sig", "ba_param", ...params.getAll("ba_param")]);
  const query = new URLSearchParams([...params].filter(([key]) => signed.has(key)));
  if (!query.has("sig")) return null;
  const { secret } = await auth.$context;
  return (await verifyOAuthQueryParams(query.toString(), secret)) ? query : null;
}

export async function authPage(request: Request, auth: ReturnType<typeof createAuth>): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (path === "/sign-in" || path === "/sign-up") {
    const signup = path === "/sign-up";
    const suffix = escapeHtml(new URL(request.url).search);
    return page({
      title: signup ? 'Create your account' : 'Sign in',
      description: signup ? 'Set up your Stockroom Inventory account.' : 'Access your company’s inventory and purchasing.',
      body: `<form data-auth="${signup ? 'sign-up/email' : 'sign-in/email'}">
        ${signup ? '<label>Full name<input name="name" autocomplete="name" required maxlength="100"></label>' : ''}
        <label>Email address<input name="email" type="email" autocomplete="email" required maxlength="254"></label>
        <label>Password<input name="password" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" ${signup ? 'minlength="8" aria-describedby="password-hint"' : ''} required maxlength="128"></label>
        ${signup ? '<small id="password-hint">Use at least 8 characters.</small>' : ''}
        <button type="submit" class="primary">${signup ? 'Create account' : 'Sign in'}</button></form>
        <p class="switch">${signup ? 'Already have an account?' : 'New to Stockroom?'} <a href="${signup ? '/sign-in' : '/sign-up'}${suffix}">${signup ? 'Sign in' : 'Create an account'}</a></p>`,
    });
  }

  const query = await verifiedQuery(request, auth);
  if (!query) return page({ title:'Connection expired',description:'Return to your chat and start connecting again.',body:'',status:400 });

  if (path === "/select-organization") {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return Response.redirect(new URL(`/sign-in?${query}`, request.url).toString(), 302);
    let organizations = await auth.api.listOrganizations({ headers: request.headers });
    if (organizations.length === 0) {
      const slug = `personal-${session.user.id.replace(/[^a-zA-Z0-9]/g, "").toLowerCase()}`;
      await auth.api.createOrganization({ body: { name: `${session.user.name}'s company`, slug, userId: session.user.id } });
      organizations = await auth.api.listOrganizations({ headers: request.headers });
    }
    const choices = organizations.map((org) => `<option value="${escapeHtml(org.id)}">${escapeHtml(org.name)}</option>`).join("");
    return page({ title:'Choose a company', description:'Choose which company to connect to this chat client.',
      body:`<form data-auth="select-organization"><label>Company<select name="organizationId" required>${choices}</select></label><button class="primary">Continue</button></form>` });
  }

  if (path === "/consent") {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return Response.redirect(new URL(`/sign-in?${query}`, request.url).toString(), 302);
    const clientId = query.get("client_id") ?? "Unknown client";
    const redirectUri = query.get("redirect_uri") ?? "";
    let destination = redirectUri;
    try { destination = new URL(redirectUri).host || redirectUri; } catch { /* Show the original URI. */ }
    return page({ title:'Review connection',description:'Confirm that you recognize this connector before granting access.',
      body:`<form data-auth="oauth2/consent"><dl><div><dt>Connector</dt><dd>${escapeHtml(clientId)}</dd></div><div><dt>Destination</dt><dd>${escapeHtml(destination)}</dd></div><div><dt>Requested access</dt><dd>${escapeHtml(query.get('scope') ?? 'None')}</dd></div></dl><button class="primary" name="accept" value="true">Allow access</button><button name="accept" value="false">Deny access</button></form>` });
  }

  return new Response("Not found", { status: 404 });
}

export const authUiJs = `
const query = new URLSearchParams(location.search);
const status = document.querySelector('#status');
function show(message, state) {
  status.hidden = false;
  status.dataset.state = state;
  status.setAttribute('role', state === 'error' ? 'alert' : 'status');
  status.textContent = message;
}
async function post(path, body) {
  const response = await fetch(path, {
    method:'POST', credentials:'same-origin', headers:{ 'content-type':'application/json' },
    body:JSON.stringify(body), signal:AbortSignal.timeout(15000)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || 'Could not complete the request. Try again.');
  return data;
}
for (const form of document.querySelectorAll('form[data-auth]')) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const buttons = Array.from(document.querySelectorAll('form[data-auth] button'));
    if (buttons.some((button) => button.disabled)) return;
    const submitter = event.submitter;
    const original = submitter?.textContent;
    const fields = Object.fromEntries(new FormData(form, submitter || undefined));
    if (query.has('sig')) fields.oauth_query = location.search.slice(1);
    buttons.forEach((button) => button.disabled = true);
    form.setAttribute('aria-busy','true');
    if (submitter) submitter.textContent = 'Working…';
    show('Submitting your request…', 'loading');
    let navigating = false;
    try {
      const name = form.dataset.auth;
      let data;
      if (name === 'select-organization' || name === 'select-billing-company') {
        await post('/api/auth/organization/set-active', { organizationId:fields.organizationId });
        data = name === 'select-organization'
          ? await post('/api/auth/oauth2/continue', { postLogin:true, oauth_query:fields.oauth_query })
          : { url:'/billing' };
      } else if (name === 'billing-checkout') {
        data = await post('/billing/checkout', { plan:fields.plan, expectedCompany:fields.expectedCompany });
      } else {
        if (name === 'oauth2/consent') fields.accept = fields.accept === 'true';
        data = await post('/api/auth/' + name, fields);
      }
      show('Success. Continuing…', 'success');
      const invite = query.get('invite');
      const destination = query.has('sig') ? '' : invite ? '/invite?id=' + encodeURIComponent(invite)
        : query.has('billing') ? '/billing' : '/';
      const target = data.url || destination;
      if (target) {
        navigating = true;
        location.assign(target);
      } else {
        show('You can return to your chat client.', 'success');
      }
    } catch (error) {
      navigating = false;
      show(error instanceof Error ? error.message : 'Please try again.', 'error');
    } finally {
      if (!navigating) {
        buttons.forEach((button) => button.disabled = false);
        form.removeAttribute('aria-busy');
        if (submitter) submitter.textContent = original;
      }
    }
  });
}
`;
