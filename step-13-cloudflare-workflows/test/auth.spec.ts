import { env, exports } from "cloudflare:workers";
import { getMigrations } from "better-auth/db/migration";
import { beforeAll, expect, it } from "vitest";
import { createAuth } from "../src/auth";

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

async function connectedUser(label: string): Promise<{ token: string; orgId: string; userId: string }> {
  const email = `${label}-${crypto.randomUUID()}@example.com`;
  const signup = await post("/api/auth/sign-up/email", { name: label, email, password: "Testpass123!" });
  expect(signup.status, await signup.clone().text()).toBe(200);
  const user = await signup.json() as { user: { id: string } };
  const cookie = signup.headers.get("set-cookie")?.split(";")[0];
  expect(cookie).toBeTruthy();
  const auth = createAuth(env, base);
  const org = await auth.api.createOrganization({ body: { name: `${label} company`, slug: `${label.toLowerCase()}-${crypto.randomUUID()}`, userId: user.user.id } });
  const active = await post("/api/auth/organization/set-active", { organizationId: org?.id }, cookie);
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
    scope: "openid profile offline_access mcp:sales:read", state: "test-state", code_challenge: challenge,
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
  return { token: tokenResult.access_token, orgId: org!.id, userId: user.user.id };
}

async function tool(token: string, name: string, args: Record<string, unknown>) {
  const response = await exports.default.fetch(new Request(`${base}/mcp`, {
    method: "POST",
    headers: {
      host: "localhost:8787",
      authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/call", "Mcp-Name": name,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args, _meta: {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": { name: "step-09-test", version: "1.0.0" },
      "io.modelcontextprotocol/clientCapabilities": {},
    } } }),
  }));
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
      'io.modelcontextprotocol/clientInfo': { name: 'step-09-test', version: '1.0.0' },
      'io.modelcontextprotocol/clientCapabilities': {},
    } } }),
  }));
  expect(response.status, await response.clone().text()).toBe(200);
  const list = await response.json() as { result: { tools: Array<{ name: string; _meta?: { ui?: { resourceUri?: string } }; annotations?: { readOnlyHint?: boolean } }> } };
  const names = list.result.tools.map((entry) => entry.name);
  expect(names).toContain('describe_schema');
  expect(names).toContain('answer_business_question');
  expect(names).toContain('compare_designs');
  expect(names).toContain('list_orders');
  expect(names).toContain('get_sales_summary');
  expect(names).toContain('create_order');
  expect(names).toContain('show_order_form');
  expect(names).toContain('get_company_playbook');
  expect(names).toContain('update_company_playbook');
  for (const [name, uri] of [['list_orders', 'ui://stockroom/orders'], ['get_sales_summary', 'ui://stockroom/sales'], ['show_order_form', 'ui://stockroom/order-form']]) {
    expect(list.result.tools.find((entry) => entry.name === name)?._meta?.ui?.resourceUri).toBe(uri);
    const resource = await exports.default.fetch(new Request(`${base}/mcp`, {
      method: 'POST', headers: {
        host: 'localhost:8787', authorization: `Bearer ${alice.token}`,
        'content-type': 'application/json', accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'resources/read', 'Mcp-Name': uri,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri, _meta: {
        'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        'io.modelcontextprotocol/clientInfo': { name: 'step-09-test', version: '1.0.0' },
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
