import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import pg from 'pg';

const config = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
const base = config.vars.PUBLIC_URL;
assert.ok(base.startsWith('https://'), 'Configure the deployed PUBLIC_URL first.');
const callback = 'http://127.0.0.1:9999/callback';
const clientMeta = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientInfo': { name: 'step-07-live-smoke', version: '1.0.0' },
  'io.modelcontextprotocol/clientCapabilities': {},
};

async function post(path, body, cookie) {
  return fetch(`${base}${path}`, { method: 'POST', headers: {
    'content-type': 'application/json', origin: base, ...(cookie ? { cookie } : {}),
  }, body: JSON.stringify(body), redirect: 'manual' });
}

async function connect(label) {
  const registered = await post('/api/auth/oauth2/register', {
    client_name: `Step 07 ${label} smoke`, redirect_uris: [callback], application_type: 'native',
    token_endpoint_auth_method: 'none',
  });
  assert.equal(registered.status, 201, `register: ${await registered.clone().text()}`);
  const { client_id: clientId } = await registered.json();
  const verifier = crypto.randomUUID() + crypto.randomUUID();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = Buffer.from(digest).toString('base64url');
  const authorize = new URL(`${base}/api/auth/oauth2/authorize`);
  for (const [key, value] of Object.entries({
    response_type: 'code', client_id: clientId, redirect_uri: callback,
    scope: 'openid profile offline_access mcp:sales:read', state: 'smoke',
    code_challenge: challenge, code_challenge_method: 'S256', resource: `${base}/mcp`,
  })) authorize.searchParams.set(key, value);
  const first = await fetch(authorize, { redirect: 'manual' });
  assert.ok(first.status === 302 || first.status === 200);
  const signInLocation = first.status === 302 ? first.headers.get('location') : (await first.json()).url;
  const signInUrl = new URL(signInLocation, base);
  assert.equal(signInUrl.pathname, '/sign-in');
  const email = `step07-${label}-${crypto.randomUUID()}@example.com`;
  const signup = await post('/api/auth/sign-up/email', {
    name: `Step 07 ${label}`, email, password: crypto.randomUUID() + 'Aa1!',
    oauth_query: signInUrl.search.slice(1),
  });
  assert.equal(signup.status, 200, `signup: ${await signup.clone().text()}`);
  const cookie = signup.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);
  const signedUp = await signup.json();
  const selectUrl = new URL(signedUp.url, base);
  assert.equal(selectUrl.pathname, '/select-organization');
  const selection = await fetch(selectUrl, { headers: { cookie } });
  assert.equal(selection.status, 200);
  const orgsResponse = await fetch(`${base}/api/auth/organization/list`, { headers: { cookie } });
  assert.equal(orgsResponse.status, 200);
  const organizations = await orgsResponse.json();
  assert.equal(organizations.length, 1);
  const orgId = organizations[0].id;
  const active = await post('/api/auth/organization/set-active', { organizationId: orgId }, cookie);
  assert.equal(active.status, 200);
  const continued = await post('/api/auth/oauth2/continue', { postLogin: true, oauth_query: selectUrl.search.slice(1) }, cookie);
  assert.equal(continued.status, 200, `continue: ${await continued.clone().text()}`);
  const consentUrl = new URL((await continued.json()).url, base);
  assert.equal(consentUrl.pathname, '/consent');
  const consent = await post('/api/auth/oauth2/consent', { accept: true, oauth_query: consentUrl.search.slice(1) }, cookie);
  assert.equal(consent.status, 200, `consent: ${await consent.clone().text()}`);
  const code = new URL((await consent.json()).url).searchParams.get('code');
  assert.ok(code);
  const tokenResponse = await fetch(`${base}/api/auth/oauth2/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: callback,
      client_id: clientId, code_verifier: verifier, resource: `${base}/mcp` }),
  });
  assert.equal(tokenResponse.status, 200, `token: ${await tokenResponse.clone().text()}`);
  const { access_token: token } = await tokenResponse.json();
  assert.ok(token);
  return { token, orgId };
}

async function tool(token, name, args = {}) {
  const response = await fetch(`${base}/mcp`, { method: 'POST', headers: {
    authorization: `Bearer ${token}`, 'content-type': 'application/json',
    accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2026-07-28',
    'Mcp-Method': 'tools/call', 'Mcp-Name': name,
  }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name, arguments: args, _meta: clientMeta } }) });
  assert.equal(response.status, 200, `${name}: ${await response.clone().text()}`);
  const json = await response.json();
  assert.equal(json.result?.isError, undefined, `${name}: ${JSON.stringify(json)}`);
  return json.result.structuredContent;
}

const shared = await connect('shared');
const sharedCompanies = await tool(shared.token, 'list_my_companies');
assert.equal(sharedCompanies.companies[0].tier, 'shared');
await tool(shared.token, 'get_company_settings');
await tool(shared.token, 'list_orders', { limit: 1 });
console.log('Shared token: company and sales tools passed.');

const enterprise = await connect('enterprise');
// Register as shared once, then move the empty test company to its dedicated route.
await tool(enterprise.token, 'list_my_companies');
const route = spawnSync('npx', ['wrangler', 'd1', 'execute', 'AUTH_DB', '--remote', '--command',
  `UPDATE tenants SET tier = 'enterprise', database_binding = 'ENTERPRISE_HYPERDRIVE' WHERE org_id = '${enterprise.orgId}'`], { encoding: 'utf8' });
assert.equal(route.status, 0, route.stderr || route.stdout);
const enterpriseCompanies = await tool(enterprise.token, 'list_my_companies');
assert.equal(enterpriseCompanies.companies[0].tier, 'enterprise');
await tool(enterprise.token, 'get_company_settings');
await tool(enterprise.token, 'list_orders', { limit: 1 });
await tool(enterprise.token, 'update_company_settings', { currency: 'EUR', fiscalYearStart: 4, salesThreshold: 12345 });
console.log('Enterprise token: dedicated route and company settings passed.');

if (process.env.NEON_URL) {
  const sharedUrl = process.env.NEON_URL;
  const enterpriseUrl = new URL(sharedUrl);
  enterpriseUrl.pathname = '/stockroom_enterprise';
  for (const [name, url, expected] of [
    ['shared', sharedUrl, false], ['enterprise', enterpriseUrl.toString(), true],
  ]) {
    const db = new pg.Client({ connectionString: url });
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query("SELECT set_config('app.tenant_id', $1, true)", [enterprise.orgId]);
      const result = await db.query('SELECT currency FROM company_settings WHERE org_id = $1', [enterprise.orgId]);
      await db.query('ROLLBACK');
      assert.equal(result.rows.length > 0, expected, `${name} database route`);
    } finally { await db.end(); }
  }
  console.log('Enterprise setting exists only in the dedicated database.');
}
