import { env, exports } from "cloudflare:workers";
import { getMigrations } from "better-auth/db/migration";
import { beforeAll, expect, it, vi } from "vitest";
import { createAuth } from "../src/auth";
import evalCases from '../evals/selection.json';
import dashboardCases from '../evals/dashboard.json';
import { handleProtectedRpc } from '../src/security-http';

const checkoutFixture = vi.hoisted(() => vi.fn(async () => 'https://checkout.stripe.com/c/pay/cs_test_fixture'));
vi.mock('../src/billing', async (original) => ({
  ...await original<typeof import('../src/billing')>(),
  beginCheckout: checkoutFixture,
}));

const base = env.PUBLIC_URL;

beforeAll(async () => {
  const auth = createAuth(env, base);
  await (await getMigrations(auth.options)).runMigrations();
  await env.AUTH_DB.exec(`CREATE TABLE IF NOT EXISTS tenants (org_id TEXT PRIMARY KEY REFERENCES organization(id) ON DELETE CASCADE, tier TEXT NOT NULL, database_binding TEXT NOT NULL);`);
});

it("advertises OAuth discovery and rejects unauthenticated MCP calls", async () => {
  const signIn = await exports.default.fetch(new Request(`${base}/sign-in`));
  expect(signIn.status).toBe(200);
  expect(signIn.headers.get("content-security-policy")).toContain("connect-src 'self'");

  const resource = await exports.default.fetch(new Request(`${base}/.well-known/oauth-protected-resource`));
  expect(resource.status).toBe(200);
  expect((await resource.json() as { resource: string }).resource).toBe(`${base}/mcp`);

  const server = await exports.default.fetch(new Request(`${base}/.well-known/oauth-authorization-server`));
  expect(server.status).toBe(200);
  const metadata = await server.json() as { authorization_endpoint: string; registration_endpoint: string };
  expect(metadata.authorization_endpoint).toContain("/oauth2/authorize");
  expect(metadata.registration_endpoint).toContain("/oauth2/register");

  const unauthorized = await exports.default.fetch(new Request(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  }));
  expect(unauthorized.status).toBe(401);
  expect(unauthorized.headers.get("www-authenticate")).toContain("oauth-protected-resource");
});

async function post(path: string, body: unknown, cookie?: string): Promise<Response> {
  return exports.default.fetch(new Request(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base, ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  }));
}

async function connectedUser(label: string, scopes = 'mcp:sales:read mcp:sales:write mcp:sales:admin', existingOrg?: string): Promise<{ token: string; orgId: string; userId: string }> {
  const email = `${label}-${crypto.randomUUID()}@example.com`;
  const signup = await post("/api/auth/sign-up/email", { name: label, email, password: "Testpass123!" });
  expect(signup.status, await signup.clone().text()).toBe(200);
  const user = await signup.json() as { user: { id: string } };
  const cookie = signup.headers.get("set-cookie")?.split(";")[0];
  expect(cookie).toBeTruthy();
  const auth = createAuth(env, base);
  const orgId = existingOrg ?? (await auth.api.createOrganization({ body: {
    name: `${label} company`, slug: `${label.toLowerCase()}-${crypto.randomUUID()}`, userId: user.user.id,
  } }))?.id;
  if (!orgId) throw new Error('Test company setup failed.');
  if (existingOrg) await env.AUTH_DB.prepare(
    'INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)',
  ).bind(crypto.randomUUID(), orgId, user.user.id, 'member', Date.now()).run();
  const active = await post("/api/auth/organization/set-active", { organizationId: orgId }, cookie);
  expect(active.status, await active.clone().text()).toBe(200);

  const registered = await post("/api/auth/oauth2/register", {
    client_name: `${label} test client`,
    redirect_uris: ["http://127.0.0.1:9999/callback"],
    application_type: "native",
    token_endpoint_auth_method: "none",
  });
  expect(registered.status, await registered.clone().text()).toBe(201);
  const client = await registered.json() as { client_id: string };
  const verifier = crypto.randomUUID() + crypto.randomUUID();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const authorize = new URL(`${base}/api/auth/oauth2/authorize`);
  for (const [key, value] of Object.entries({
    response_type: "code", client_id: client.client_id, redirect_uri: "http://127.0.0.1:9999/callback",
    scope: `openid profile offline_access ${scopes}`, state: "test-state", code_challenge: challenge,
    code_challenge_method: "S256", resource: `${base}/mcp`,
  })) authorize.searchParams.set(key, value);
  const approval = await exports.default.fetch(new Request(authorize, { headers: { cookie: cookie! }, redirect: "manual" }));
  expect(approval.status, await approval.clone().text()).toBe(302);
  const consentUrl = approval.headers.get("location");
  expect(consentUrl).toContain("/consent?");
  const consentQuery = new URL(consentUrl!, base).search.slice(1);
  const consent = await post("/api/auth/oauth2/consent", { accept: true, oauth_query: consentQuery }, cookie);
  expect(consent.status, await consent.clone().text()).toBe(200);
  const consentResult = await consent.json() as { url: string };
  const code = new URL(consentResult.url).searchParams.get("code");
  expect(code).toBeTruthy();
  const token = await exports.default.fetch(new Request(`${base}/api/auth/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: code!, redirect_uri: "http://127.0.0.1:9999/callback", client_id: client.client_id, code_verifier: verifier, resource: `${base}/mcp` }),
  }));
  expect(token.status, await token.clone().text()).toBe(200);
  const tokenResult = await token.json() as { access_token: string };
  expect(tokenResult.access_token).toBeTruthy();
  return { token: tokenResult.access_token, orgId, userId: user.user.id };
}

function toolResponse(token: string, name: string, args: Record<string, unknown>,
  capabilities = {}, retry = {}) {
  return exports.default.fetch(new Request(`${base}/mcp`, {
    method: "POST",
    headers: {
      host: "localhost:8787",
      authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/call", "Mcp-Name": name,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args, ...retry, _meta: {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": { name: "step-20-test", version: "1.0.0" },
      "io.modelcontextprotocol/clientCapabilities": capabilities,
    } } }),
  }));
}

async function tool(token: string, name: string, args: Record<string, unknown>) {
  const response = await toolResponse(token, name, args);
  expect(response.status, await response.clone().text()).toBe(200);
  return response.json() as Promise<{ result: { isError?: boolean; structuredContent?: Record<string, unknown> } }>;
}

it('exposes sales tools and rechecks admin membership', async () => {
  const alice = await connectedUser('Alice');
  const response = await exports.default.fetch(new Request(`${base}/mcp`, {
    method: 'POST',
    headers: {
      host: 'localhost:8787', authorization: `Bearer ${alice.token}`,
      'content-type': 'application/json', accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/list',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientInfo': { name: 'step-20-test', version: '1.0.0' },
      'io.modelcontextprotocol/clientCapabilities': {},
    } } }),
  }));
  expect(response.status, await response.clone().text()).toBe(200);
  const list = await response.json() as { result: { tools: Array<{ name: string; _meta?: { ui?: { resourceUri?: string } }; annotations?: { readOnlyHint?: boolean } }> } };
  const names = list.result.tools.map((entry) => entry.name);
  for (const entry of [...evalCases, ...dashboardCases]) {
    const declared = list.result.tools.find((tool) => tool.name === entry.tool);
    expect(declared?.annotations?.readOnlyHint, entry.id).toBe(true);
    expect(declared?._meta?.ui?.resourceUri ?? null, entry.id).toBe(entry.widget);
  }
  expect(names).toContain('describe_schema');
  expect(names).toContain('answer_business_question');
  expect(names).toContain('compare_designs');
  expect(names).toContain('list_orders');
  expect(names).toContain('get_sales_summary');
  expect(names).toContain('create_order');
  expect(names).toContain('show_order_form');
  expect(list.result.tools.find(({ name }) => name === 'get_my_plan')?._meta)
    .toMatchObject({ securitySchemes: [{ type: 'oauth2', scopes: ['mcp:sales:read'] }] });
  for (const name of ['begin_plan_upgrade', 'get_billing_link']) {
    expect(list.result.tools.find((entry) => entry.name === name)?._meta)
      .toMatchObject({ securitySchemes: [{ type: 'oauth2', scopes: ['mcp:sales:read', 'mcp:sales:write', 'mcp:sales:admin'] }] });
  }
  expect(names).toContain('get_company_playbook');
  expect(names).toContain('update_company_playbook');
  for (const [name, uri] of [['list_orders', 'ui://stockroom/orders'], ['get_sales_summary', 'ui://stockroom/sales'], ['show_order_form', 'ui://stockroom/order-form'],
    ['view_draft', 'ui://stockroom/draft-order'], ['show_report_task', 'ui://stockroom/task-status'],
    ['get_sales_kpis', 'ui://stockroom/sales-kpis'], ['get_sales_forecast', 'ui://stockroom/sales-forecast'],
    ['get_import_status', 'ui://stockroom/import-status']]) {
    expect(list.result.tools.find((entry) => entry.name === name)?._meta?.ui?.resourceUri).toBe(uri);
    const resource = await exports.default.fetch(new Request(`${base}/mcp`, {
      method: 'POST', headers: {
        host: 'localhost:8787', authorization: `Bearer ${alice.token}`,
        'content-type': 'application/json', accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'resources/read', 'Mcp-Name': uri,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri, _meta: {
        'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        'io.modelcontextprotocol/clientInfo': { name: 'step-20-test', version: '1.0.0' },
        'io.modelcontextprotocol/clientCapabilities': {},
      } } }),
    }));
    expect(resource.status, await resource.clone().text()).toBe(200);
    const read = await resource.json() as { result: { contents: Array<{ mimeType: string; text: string }> } };
    expect(read.result.contents[0].mimeType).toBe('text/html;profile=mcp-app');
    expect(read.result.contents[0].text).toContain('<div id="root"></div>');
  }
  expect(names).not.toContain('create_note');
  expect(list.result.tools.find((entry) => entry.name === 'create_order')?.annotations?.readOnlyHint).toBe(false);

  const foreignInput = await tool(alice.token, 'list_orders', { limit: 1, orgId: 'another-company' });
  expect(foreignInput.result.isError).toBe(true);
  const admin = await tool(alice.token, 'list_company_members', {});
  expect(admin.result.isError).toBeFalsy();
  await env.AUTH_DB.prepare('UPDATE member SET role = ? WHERE organizationId = ? AND userId = ?')
    .bind('member', alice.orgId, alice.userId).run();
  const demoted = await tool(alice.token, 'list_company_members', {});
  expect(demoted.result.isError).toBe(true);
  const settingsDenied = await tool(alice.token, 'update_company_settings', { currency: 'USD', fiscalYearStart: 1, salesThreshold: 100 });
  expect(settingsDenied.result.isError).toBe(true);
  const playbookDenied = await tool(alice.token, 'update_company_playbook', {
    salesTargets: '10000 monthly', productTerms: 'Cartons', signOffSteps: 'Manager approval',
  });
  expect(playbookDenied.result.isError).toBe(true);
  await env.AUTH_DB.prepare('DELETE FROM member WHERE organizationId = ? AND userId = ?').bind(alice.orgId, alice.userId).run();
  const removed = await exports.default.fetch(new Request(`${base}/mcp`, {
    method: 'POST', headers: { authorization: `Bearer ${alice.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  }));
  expect(removed.status).toBe(403);
});

it("continues a new user's browser sign-in through company selection and consent", async () => {
  const registration = await post("/api/auth/oauth2/register", {
    client_name: "Browser flow test", redirect_uris: ["http://127.0.0.1:9999/callback"],
    application_type: "native", token_endpoint_auth_method: "none",
  });
  expect(registration.status).toBe(201);
  const client = await registration.json() as { client_id: string };
  const start = new URL(`${base}/api/auth/oauth2/authorize`);
  for (const [key, value] of Object.entries({
    response_type: "code", client_id: client.client_id, redirect_uri: "http://127.0.0.1:9999/callback",
    scope: "openid mcp:sales:read", state: "browser-flow", code_challenge: "A".repeat(43),
    code_challenge_method: "S256", resource: `${base}/mcp`,
  })) start.searchParams.set(key, value);
  const first = await exports.default.fetch(new Request(start, { redirect: "manual" }));
  expect(first.status, await first.clone().text()).toBe(302);
  const signInUrl = new URL(first.headers.get("location")!, base);
  expect(signInUrl.pathname).toBe("/sign-in");
  const signup = await post("/api/auth/sign-up/email", {
    name: "New user", email: `new-${crypto.randomUUID()}@example.com`, password: "Testpass123!",
    oauth_query: signInUrl.search.slice(1),
  });
  expect(signup.status, await signup.clone().text()).toBe(200);
  const cookie = signup.headers.get("set-cookie")?.split(";")[0];
  expect(cookie).toBeTruthy();
  const signedUp = await signup.json() as { url?: string };
  const selectUrl = new URL(signedUp.url!, base);
  expect(selectUrl.pathname).toBe("/select-organization");
  const selection = await exports.default.fetch(new Request(selectUrl, { headers: { cookie: cookie! } }));
  expect(selection.status, await selection.clone().text()).toBe(200);
  expect(await selection.text()).toContain("Choose a company");
  const auth = createAuth(env, base);
  const organizations = await auth.api.listOrganizations({ headers: new Headers({ cookie: cookie! }) });
  expect(organizations).toHaveLength(1);
  const setActive = await post("/api/auth/organization/set-active", { organizationId: organizations[0].id }, cookie);
  expect(setActive.status).toBe(200);
  const continued = await post("/api/auth/oauth2/continue", { postLogin: true, oauth_query: selectUrl.search.slice(1) }, cookie);
  expect(continued.status, await continued.clone().text()).toBe(200);
  const next = await continued.json() as { url: string };
  expect(new URL(next.url, base).pathname).toBe("/consent");
});

it('rejects tools outside the granted scope and permits reads', async () => {
  const viewer = await connectedUser('Viewer', 'mcp:sales:read');
  const denied = await toolResponse(viewer.token, 'add_to_draft', {});
  expect(denied.status).toBe(403);
  expect(denied.headers.get('www-authenticate')).toContain('mcp:sales:write');
  expect((await tool(viewer.token, 'view_draft', {})).result.structuredContent).toEqual({ draft: null });
});

const draftLine = { customerId: 'fixture-customer', orderedAt: '2026-11-01', productId: 'fixture-product', quantity: 1 };

it('binds fallback confirmations to company, user, operation and the current draft', async () => {
  const first = await connectedUser('First');
  const second = await connectedUser('Second');
  await tool(first.token, 'add_to_draft', draftLine);
  await tool(second.token, 'add_to_draft', draftLine);
  const draft = (await tool(first.token, 'clear_draft', {})).result.structuredContent!;
  expect(draft.confirmationRequired).toBe(true);
  expect((await tool(first.token, 'clear_draft', { answer: 'DISCARD' })).result.isError).toBe(true);
  const confirmed = { confirmationToken: draft.confirmationToken, answer: 'DISCARD' };
  expect((await tool(second.token, 'clear_draft', confirmed)).result.isError).toBe(true);
  expect((await tool(first.token, 'clear_draft', { ...confirmed, answer: 'KEEP' })).result.isError).toBe(true);
  await tool(first.token, 'add_to_draft', draftLine);
  expect((await tool(first.token, 'clear_draft', confirmed)).result.isError).toBe(true);
  const fresh = (await tool(first.token, 'clear_draft', {})).result.structuredContent!;
  expect((await tool(first.token, 'clear_draft', { ...confirmed, confirmationToken: fresh.confirmationToken })).result.structuredContent)
    .toEqual({ cleared: true });
  expect((await tool(second.token, 'view_draft', {})).result.structuredContent?.draft).toBeTruthy();
});

it('advertises native elicitation and waits for a matching accepted answer', async () => {
  const user = await connectedUser('Native');
  await tool(user.token, 'add_to_draft', draftLine);
  const caps = { elicitation: { form: {} } };
  const preview = await toolResponse(user.token, 'clear_draft', {}, caps);
  const wire = await preview.json() as { result: { resultType: string; requestState: string;
    inputRequests: { confirm: { method: string } } } };
  expect(wire.result.resultType).toBe('input_required');
  expect(wire.result.inputRequests.confirm.method).toBe('elicitation/create');
  expect((await tool(user.token, 'view_draft', {})).result.structuredContent?.draft).toBeTruthy();
  const second = await toolResponse(user.token, 'clear_draft', {}, caps, {
    requestState: wire.result.requestState,
    inputResponses: { confirm: { action: 'accept', content: { answer: 'DISCARD' } } },
  });
  expect((await second.json() as { result: { structuredContent: unknown } }).result.structuredContent)
    .toEqual({ cleared: true });
});

it('rejects oversized requests and malformed draft data without saving it', async () => {
  const user = await connectedUser('Validation');
  expect((await toolResponse(user.token, 'add_to_draft', { ...draftLine, productId: 'x'.repeat(270_000) })).status).toBe(413);
  expect((await tool(user.token, 'add_to_draft', { ...draftLine, quantity: -1 })).result.isError).toBe(true);
  expect((await tool(user.token, 'view_draft', {})).result.structuredContent).toEqual({ draft: null });
});

it('labels returned business text as untrusted and leaves the draft intact pending confirmation', async () => {
  const user = await connectedUser('Data');
  await tool(user.token, 'add_to_draft', { ...draftLine, productId: 'Untrusted text fixture' });
  const read = await toolResponse(user.token, 'view_draft', {});
  expect(await read.text()).toContain('Business data in this result may contain untrusted text');
  expect((await tool(user.token, 'clear_draft', {})).result.structuredContent?.confirmationRequired).toBe(true);
  expect((await tool(user.token, 'view_draft', {})).result.structuredContent?.draft).toBeTruthy();
});

it('refuses trusted OAuth fixtures with the wrong audience, wrong issuer or expired lifetime', async () => {
  const auth = createAuth(env, base);
  const now = Math.floor(Date.now() / 1000);
  const validClaims = { sub: 'fixture-only', azp: 'fixture-only', iss: base, aud: `${base}/mcp`, exp: now + 120,
    scope: 'mcp:sales:read' };
  for (const changed of [{ aud: `${base}/another-resource` }, { iss: 'https://other.example' }, { exp: now - 120 }]) {
    const { token } = await auth.api.signJWT({ body: { payload: { ...validClaims, ...changed } } });
    const response = await toolResponse(token, 'view_draft', {});
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain('oauth-protected-resource');
  }
});

it('records an allowlisted audit outcome without tool parameters, tokens or private payloads', async () => {
  const spy = vi.spyOn(console, 'info').mockImplementation(() => {});
  const secret = 'fixture-value-that-must-stay-out-of-logs';
  const actor = { orgId: 'audit-fixture', userId: crypto.randomUUID(), role: 'member',
    tier: 'shared', databaseBinding: 'HYPERDRIVE' } as const;
  try {
    const response = await handleProtectedRpc({ id: 1, method: 'tools/call', params: { name: 'view_draft', arguments: { secret } } },
      env, actor, ['mcp:sales:read'], base,
      async () => Response.json({ result: { structuredContent: { fixture: secret } } }));
    const requestId = response.headers.get('x-stockroom-request-id');
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(spy).toHaveBeenCalledWith({
      event: 'mcp.operation', company: 'org:audit-fixture:audit', actor: actor.userId,
      operation: 'view_draft', time: expect.any(String), outcome: 'completed',
      requestId, durationMs: expect.any(Number), errorType: null,
    });
    expect(JSON.stringify(spy.mock.calls)).not.toContain(secret);
  } finally {
    spy.mockRestore();
  }
});

it('isolates drafts between signed-in users at the same company and across companies', async () => {
  const author = await connectedUser('DraftAuthor');
  const peer = await connectedUser('DraftPeer', 'mcp:sales:read mcp:sales:write', author.orgId);
  const outsider = await connectedUser('OtherCompany');
  const saved = await tool(author.token, 'add_to_draft', draftLine);
  expect(saved.result.structuredContent?.draft).toMatchObject({ customerId: draftLine.customerId });
  expect((await tool(peer.token, 'view_draft', {})).result.structuredContent).toEqual({ draft: null });
  expect((await tool(outsider.token, 'view_draft', {})).result.structuredContent).toEqual({ draft: null });
  await tool(peer.token, 'add_to_draft', { ...draftLine, customerId: 'peer-customer' });
  expect((await tool(author.token, 'view_draft', {})).result.structuredContent?.draft).toMatchObject({
    customerId: draftLine.customerId,
  });
});

it('meters the company, keeps plan recovery available, and quotes report cost before reservation', async () => {
  const actor = await connectedUser('BillingOwner');
  const plan = await tool(actor.token, 'get_my_plan', {});
  const company = env.COMPANY_USAGE.getByName('org:' + actor.orgId);
  const preview = await toolResponse(actor.token, 'generate_sales_report', { year: 2026 },
    { elicitation: { form: {} } });
  expect((await preview.json() as { result: unknown }).result).toMatchObject({
    resultType: 'input_required',
    inputRequests: { confirm: { params: { message: expect.stringContaining('uses 12 of the 100') } } },
  });
  expect(await company.meter(100, 0)).toMatchObject({ used: 0 });
  expect(plan.result.structuredContent).toMatchObject({ plan: 'free', limit: 100, used: 0 });
  await tool(actor.token, 'show_order_form', {});
  expect(await company.meter(100, 99)).toMatchObject({ used: 100 });
  expect((await tool(actor.token, 'show_order_form', {})).result).toMatchObject({
    isError: true, structuredContent: { billingUrl: new URL('/billing', base).href },
  });
  expect((await tool(actor.token, 'get_my_plan', {})).result.structuredContent).toMatchObject({ used: 100, remaining: 0 });
  await env.AUTH_DB.prepare('UPDATE member SET role = ? WHERE organizationId = ? AND userId = ?')
    .bind('member', actor.orgId, actor.userId).run();
  expect((await tool(actor.token, 'begin_plan_upgrade', { plan: 'pro' })).result.isError).toBe(true);
});

it('returns a Stripe link by default and opens URL elicitation on request', async () => {
  checkoutFixture.mockClear();
  const owner = await connectedUser('StripeOwner');
  const caps = { elicitation: { url: {} } };
  const url = 'https://checkout.stripe.com/c/pay/cs_test_fixture';
  const direct = await toolResponse(owner.token, 'begin_plan_upgrade', { plan: 'pro' }, caps);
  expect((await direct.json() as { result: unknown }).result).toMatchObject({
    resultType: 'complete', structuredContent: { url },
  });
  const args = { plan: 'pro', delivery: 'url_prompt' };
  const preview = await toolResponse(owner.token, 'begin_plan_upgrade', args, caps);
  const wire = await preview.json() as { result: { requestState: string } };
  expect(wire.result).toMatchObject({ resultType: 'input_required',
    inputRequests: { checkout: { params: { mode: 'url', url } } } });
  expect(wire.result.requestState).toBeTruthy();
  const opened = await toolResponse(owner.token, 'begin_plan_upgrade', args, caps,
    { requestState: wire.result.requestState, inputResponses: { checkout: { action: 'accept' } } });
  expect((await opened.json() as { result: unknown }).result).toMatchObject({ resultType: 'complete' });
  expect(checkoutFixture).toHaveBeenCalledTimes(2);
  expect((await tool(owner.token, 'begin_plan_upgrade', args)).result.structuredContent).toEqual({ url });
});

it('requests the complete billing scope upgrade without calling Stripe on a read-only grant', async () => {
  checkoutFixture.mockClear();
  const owner = await connectedUser('ReadOnlyBillingOwner', 'mcp:sales:read');
  expect((await tool(owner.token, 'get_my_plan', {})).result.isError).toBeFalsy();
  for (const name of ['begin_plan_upgrade', 'get_billing_link']) {
    const response = await toolResponse(owner.token, name, { plan: 'pro' });
    expect(response.status).toBe(403);
    const challenge = response.headers.get('www-authenticate');
    expect(challenge).toContain('error="insufficient_scope"');
    expect(challenge).toContain('scope="mcp:sales:read mcp:sales:write mcp:sales:admin"');
  }
  expect(checkoutFixture).not.toHaveBeenCalled();
});
