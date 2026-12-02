import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { createAuth } from "./auth";

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character] ?? character);
}

function html(title: string, content: string): Response {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)} · Stockroom</title><style>body{font:16px system-ui;max-width:32rem;margin:4rem auto;padding:0 1rem;color:#17212b}form{display:grid;gap:1rem}input,select,button{font:inherit;padding:.7rem}button{cursor:pointer;background:#153a5b;color:white;border:0;border-radius:.4rem}button.secondary{background:#edf1f5;color:#17212b}label{display:grid;gap:.3rem}#status{min-height:1.5rem;color:#a11}</style></head><body><h1>${escapeHtml(title)}</h1>${content}<p id="status" role="status"></p><script type="module" src="/auth-ui.js"></script></body></html>`, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
  });
}

async function verifiedQuery(request: Request, bindings: Env): Promise<URLSearchParams | null> {
  const params = new URL(request.url).searchParams;
  const signed = new Set(["sig", "ba_param", ...params.getAll("ba_param")]);
  const query = new URLSearchParams([...params].filter(([key]) => signed.has(key)));
  if (!query.has("sig")) return null;
  const auth = createAuth(bindings, new URL(request.url).origin);
  const { secret } = await auth.$context;
  return (await verifyOAuthQueryParams(query.toString(), secret)) ? query : null;
}

export async function authPage(request: Request, bindings: Env): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (path === "/sign-in") {
    return html("Sign in to Stockroom", `<p>Sign in or create an account to explore sales data.</p><form id="sign-in"><label>Email<input name="email" type="email" autocomplete="email" required></label><label>Password<input name="password" type="password" autocomplete="current-password" required></label><button>Sign in</button></form><hr><form id="sign-up"><label>Name<input name="name" autocomplete="name" required></label><label>Email<input name="email" type="email" autocomplete="email" required></label><label>Password<input name="password" type="password" autocomplete="new-password" minlength="8" required></label><button class="secondary">Create account</button></form>`);
  }

  const query = await verifiedQuery(request, bindings);
  if (!query) return new Response("This authorization request is invalid or expired. Start connecting again.", { status: 400 });
  const auth = createAuth(bindings, new URL(request.url).origin);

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
    return html("Choose a company", `<p>This company will be bound to the connection. Its sales data stays separate from other companies.</p><form id="select-organization"><label>Company<select name="organizationId" required>${choices}</select></label><button>Continue</button></form>`);
  }

  if (path === "/consent") {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return Response.redirect(new URL(`/sign-in?${query}`, request.url).toString(), 302);
    const clientId = query.get("client_id") ?? "Unknown client";
    const redirectUri = query.get("redirect_uri") ?? "";
    let destination = redirectUri;
    try { destination = new URL(redirectUri).host || redirectUri; } catch { /* Show the original URI. */ }
    return html("Approve connection", `<p>The client <strong>${escapeHtml(clientId)}</strong> requests access to your Stockroom sales data.</p><p>Response destination: <strong>${escapeHtml(destination)}</strong></p><p>Requested scopes: ${escapeHtml(query.get("scope") ?? "none")}</p><form id="consent"><button name="accept" value="true">Allow access</button><button name="accept" value="false" class="secondary">Deny</button></form>`);
  }

  return new Response("Not found", { status: 404 });
}

export const authUiJs = `const signedQuery=location.search.slice(1);
const status=document.querySelector('#status');
async function post(path,body){const response=await fetch('/api/auth/'+path,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const data=await response.json();if(!response.ok)throw new Error(data.message||data.error||'Request failed');if(data.url){location.assign(data.url);return;}status.textContent='Done. Return to your connector to continue.';}
for(const id of ['sign-in','sign-up']){document.querySelector('#'+id)?.addEventListener('submit',async(event)=>{event.preventDefault();const fields=Object.fromEntries(new FormData(event.currentTarget));status.textContent='Working…';try{await post(id+'/email',{...fields,oauth_query:signedQuery});}catch(error){status.textContent=error.message;}});}
document.querySelector('#select-organization')?.addEventListener('submit',async(event)=>{event.preventDefault();const fields=Object.fromEntries(new FormData(event.currentTarget));status.textContent='Working…';try{await post('organization/set-active',fields);await post('oauth2/continue',{postLogin:true,oauth_query:signedQuery});}catch(error){status.textContent=error.message;}});
document.querySelector('#consent')?.addEventListener('click',async(event)=>{if(event.target.tagName!=='BUTTON')return;event.preventDefault();status.textContent='Working…';try{await post('oauth2/consent',{accept:event.target.value==='true',oauth_query:signedQuery});}catch(error){status.textContent=error.message;}});`;
