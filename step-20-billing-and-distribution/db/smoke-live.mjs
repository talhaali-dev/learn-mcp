import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { evaluate } from '../evals/remote.mjs';

const config = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
const base = process.env.PUBLIC_URL ?? config.vars.PUBLIC_URL;
const remote = base.startsWith('https://');
const callback = 'http://127.0.0.1:9999/callback';
const clientMeta = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientInfo': { name: 'step-20-live-smoke', version: '1.0.0' },
  'io.modelcontextprotocol/clientCapabilities': {},
};

async function post(path, body, cookie) {
  return fetch(`${base}${path}`, { method: 'POST', headers: {
    'content-type': 'application/json', origin: base, ...(cookie ? { cookie } : {}),
  }, body: JSON.stringify(body), redirect: 'manual' });
}

async function connect(label) {
  const registered = await post('/api/auth/oauth2/register', {
    client_name: `Step 20 ${label} smoke`, redirect_uris: [callback], application_type: 'native',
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
    scope: 'openid profile offline_access mcp:sales:read mcp:sales:write mcp:sales:admin', state: 'smoke',
    code_challenge: challenge, code_challenge_method: 'S256', resource: `${base}/mcp`,
  })) authorize.searchParams.set(key, value);
  const first = await fetch(authorize, { redirect: 'manual' });
  assert.ok(first.status === 302 || first.status === 200);
  const signInLocation = first.status === 302 ? first.headers.get('location') : (await first.json()).url;
  const signInUrl = new URL(signInLocation, base);
  assert.equal(signInUrl.pathname, '/sign-in');
  const email = `step19-${label}-${crypto.randomUUID()}@example.com`;
  const signup = await post('/api/auth/sign-up/email', {
    name: `Step 20 ${label}`, email, password: crypto.randomUUID() + 'Aa1!',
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

// The smoke runner uses only its disposable fixtures to exercise both confirmation calls.
const confirmations = { create_order: 'ORDER', bulk_import_orders: 'IMPORT', approve_report: 'PUBLISH', start_sales_report: 'REPORT', generate_sales_report: 'REPORT', add_policy_document: 'REPLACE' };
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
  const data = json.result.structuredContent;
  if (data?.confirmationRequired && confirmations[name] && !args.confirmationToken)
    return tool(token, name, { ...args, confirmationToken: data.confirmationToken, answer: confirmations[name] });
  return data;
}

const shared = await connect('shared');
if (process.argv.includes('--events-only')) {
  const capability = { ...clientMeta,
    'io.modelcontextprotocol/clientCapabilities': { extensions: { 'io.modelcontextprotocol/events': {} } } };
  async function eventRpc(method, params = {}) {
    const response = await fetch(`${base}/mcp`, { method: 'POST', headers: {
      authorization: `Bearer ${shared.token}`, 'content-type': 'application/json',
      accept: 'application/json', 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': method,
    }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method,
      params: { ...params, _meta: capability } }) });
    assert.equal(response.status, 200, `${method}: ${await response.clone().text()}`);
    const json = await response.json();
    assert.ok(json.result, `${method}: ${JSON.stringify(json)}`);
    return json.result;
  }
  const discovered = await eventRpc('server/discover');
  assert.ok(discovered.capabilities.extensions['io.modelcontextprotocol/events']);
  const listed = await eventRpc('events/list');
  assert.deepEqual(listed.events.map((event) => event.name), ['order.created', 'sales.threshold_reached']);
  const poll = await eventRpc('events/poll', { name: 'order.created', arguments: {}, cursor: null });
  assert.deepEqual(poll.events, []);
  assert.equal(typeof poll.cursor, 'string');
  await tool(shared.token, 'set_event_subscriptions', { names: ['order.created'] });
  const db = new pg.Client({ connectionString: process.env.NEON_URL });
  await db.connect();
  try {
    await db.query('BEGIN');
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [shared.orgId]);
    await db.query('INSERT INTO customers (org_id, customer_id, name, email, city) VALUES ($1, $2, $3, $4, $5)',
      [shared.orgId, 'EVENT-CUSTOMER', 'Event Smoke Customer', 'event-smoke@example.test', 'Test City']);
    await db.query('INSERT INTO categories (org_id, category_id, name) VALUES ($1, $2, $3)',
      [shared.orgId, 'EVENT-CATEGORY', 'Event Smoke Category']);
    await db.query('INSERT INTO products (org_id, product_id, category_id, name, catalog_price) VALUES ($1, $2, $3, $4, $5)',
      [shared.orgId, 'EVENT-PRODUCT', 'EVENT-CATEGORY', 'Event Smoke Product', '12.00']);
    await db.query('COMMIT');
  } catch (error) { await db.query('ROLLBACK'); throw error; }
  finally { await db.end(); }
  await tool(shared.token, 'update_company_settings', { currency: 'USD', fiscalYearStart: 1, salesThreshold: 10 });
  const order = await tool(shared.token, 'create_order', { customerId: 'EVENT-CUSTOMER',
    orderedAt: new Date().toISOString().slice(0, 10), items: [{ productId: 'EVENT-PRODUCT', quantity: 1 }] });
  assert.ok(order.orderId);
  const created = await eventRpc('events/poll', { name: 'order.created', arguments: {}, cursor: poll.cursor });
  assert.equal(created.events[0]?.data.orderId, order.orderId);
  const threshold = await eventRpc('events/poll', { name: 'sales.threshold_reached', arguments: {}, cursor: poll.cursor });
  assert.equal(threshold.events[0]?.data.threshold, '10.00');
  const recent = await tool(shared.token, 'list_recent_events', { limit: 5 });
  assert.equal(recent.events.length, 2);
  let inbox;
  for (let attempt = 0; attempt < 15; attempt++) {
    inbox = await tool(shared.token, 'list_recent_events', { limit: 5, subscribedOnly: true });
    if (inbox.events.some((event) => event.eventId === created.events[0].eventId)) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  assert.ok(inbox.events.some((event) => event.eventId === created.events[0].eventId));
  console.log('Live Events creation, threshold, poll, queued inbox and fallback passed.');
  process.exit(0);
}
if (process.argv.includes('--background-only')) {
  const csv = 'customer_id,ordered_at,product_id,quantity\nmissing-customer,2026-12-01,missing-product,1';
  const started = await tool(shared.token, 'bulk_import_orders', { csv });
  assert.ok(started.importId);
  async function until(read, done, label) {
    const deadline = Date.now() + 180_000;
    while (Date.now() < deadline) {
      const result = await read();
      if (done(result)) return result;
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    throw new Error(`${label} did not finish in three minutes.`);
  }
  const imported = await until(() => tool(shared.token, 'get_import_status',
    { importId: started.importId }), (status) => status.state === 'finished', 'Import');
  assert.deepEqual([imported.done, imported.failed], [0, 1]);
  console.log('Live queue import completed and reported its bad row.');

  const report = await tool(shared.token, 'start_sales_report', { year: 2026 });
  assert.ok(report.reportId);
  await until(() => tool(shared.token, 'get_report_status', { reportId: report.reportId }),
    (status) => status.state === 'awaiting_approval', 'Report preparation');
  await tool(shared.token, 'approve_report', { reportId: report.reportId });
  const published = await until(() => tool(shared.token, 'get_report_status',
    { reportId: report.reportId }), (status) => status.state === 'published', 'Report approval');
  assert.equal(published.monthly.length, 12);
  console.log('Live report Workflow prepared, received approval and published.');
  process.exit(0);
}
const sharedCompanies = await tool(shared.token, 'list_my_companies');
assert.equal(sharedCompanies.companies[0].tier, 'shared');
await tool(shared.token, 'get_company_settings');
await tool(shared.token, 'list_orders', { limit: 1 });
console.log('Shared token: company and sales tools passed.');

if (process.argv.includes('--widgets-only')) {
  async function mcp(method, params, name, metadata = clientMeta) {
    const response = await fetch(`${base}/mcp`, { method: 'POST', headers: {
      authorization: `Bearer ${shared.token}`, 'content-type': 'application/json',
      accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2026-07-28',
      'Mcp-Method': method, ...(name ? { 'Mcp-Name': name } : {}),
    }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: metadata } }) });
    assert.equal(response.status, 200, `${method}: ${await response.clone().text()}`);
    return (await response.json()).result;
  }
  const list = await mcp('tools/list', {});
  for (const [toolName, scopes] of [
    ['get_my_plan', ['mcp:sales:read']],
    ['begin_plan_upgrade', ['mcp:sales:read', 'mcp:sales:write', 'mcp:sales:admin']],
    ['get_billing_link', ['mcp:sales:read', 'mcp:sales:write', 'mcp:sales:admin']],
  ]) {
    assert.deepEqual(list.tools.find(({ name }) => name === toolName)?._meta?.securitySchemes,
      [{ type: 'oauth2', scopes }]);
  }
  for (const [name, uri] of [
    ['list_orders', 'ui://stockroom/orders'],
    ['get_sales_summary', 'ui://stockroom/sales'],
    ['get_sales_kpis', 'ui://stockroom/sales-kpis'],
    ['get_sales_forecast', 'ui://stockroom/sales-forecast'],
    ['get_import_status', 'ui://stockroom/import-status'],
    ['get_my_plan', 'ui://stockroom/billing'],
    ['view_draft', 'ui://stockroom/draft-order'],
    ['show_report_task', 'ui://stockroom/task-status'],
    ['show_order_form', 'ui://stockroom/order-form'],
  ]) {
    assert.equal(list.tools.find((entry) => entry.name === name)?._meta?.ui?.resourceUri, uri);
    const resource = await mcp('resources/read', { uri }, uri);
    assert.equal(resource.contents[0].mimeType, 'text/html;profile=mcp-app');
    assert.ok(resource.contents[0].text.includes('<div id="root"></div>'));
  }
  await tool(shared.token, 'get_sales_summary', { groupBy: 'month' });
  const totals = await tool(shared.token, 'get_sales_kpis', { from: '2026-01-01', to: '2026-12-31' });
  assert.equal(totals.orders, 0);
  const forecast = await tool(shared.token, 'get_sales_forecast', { year: 2026, quarter: 3 });
  assert.deepEqual(forecast.rows.map(({ month, estimate }) => [month, estimate]),
    [['2026-07', null], ['2026-08', null], ['2026-09', null]]);
  await tool(shared.token, 'show_order_form');
  const billing = await tool(shared.token, 'get_my_plan');
  assert.equal(billing.plan, 'free');
  assert.ok(billing.used > 0 && billing.remaining === billing.limit - billing.used);
  if (process.argv.includes('--stripe-checkout')) {
    const key = process.env.STRIPE_SECRET_KEY;
    assert.ok(/^(?:sk|rk)_test_[a-zA-Z0-9]+$/.test(key ?? ''), 'A Stripe sandbox key is required for the checkout check.');
    assert.equal(billing.canUpgrade, true);
    const name = 'begin_plan_upgrade';
    const metadata = { ...clientMeta, 'io.modelcontextprotocol/clientCapabilities': { elicitation: { url: {} } } };
    const checkout = await mcp('tools/call', { name, arguments: { plan: 'pro' } }, name, metadata);
    const url = URL.parse(checkout?.structuredContent?.url);
    assert.ok(url && url.origin === 'https://checkout.stripe.com' && !url.username && !url.password,
      'Checkout must return a Stripe-hosted HTTPS link.');
    const sessionId = url.pathname.split('/').at(-1);
    assert.ok(/^cs_test_[a-zA-Z0-9]+$/.test(sessionId ?? ''), 'Checkout must return a sandbox session.');
    try {
      assert.equal(checkout.resultType, 'complete');
      const args = { plan: 'pro', delivery: 'url_prompt' };
      const prompt = await mcp('tools/call', { name, arguments: args }, name, metadata);
      assert.equal(prompt?.resultType, 'input_required');
      assert.equal(prompt.inputRequests?.checkout?.params?.mode, 'url');
      assert.ok(prompt.inputRequests?.checkout?.params?.url === url.href, 'The URL prompt must reuse the sandbox checkout.');
      const fallback = await mcp('tools/call', { name, arguments: args }, name);
      assert.equal(fallback?.resultType, 'complete');
      assert.ok(fallback.structuredContent?.url === url.href, 'A client without URL elicitation must get the same checkout link.');
    } finally {
      // This session belongs to the disposable smoke account. Close it without paying.
      const expired = await fetch(`https://api.stripe.com/v1/checkout/sessions/${sessionId}/expire`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
        headers: { authorization: `Bearer ${key}`, 'Stripe-Version': '2026-11-18.endive' },
      });
      assert.equal(expired.status, 200, 'Could not expire the sandbox smoke checkout.');
    }
    console.log('The billing tool returned a direct link and an explicit URL prompt for the same Stripe sandbox checkout. The test session was expired without payment.');
  }
  console.log('Live Step 20 widget tools and HTML resources passed.');
  process.exit(0);
}

const enterprise = await connect('enterprise');
// Register as shared once, then move the empty test company to its dedicated route.
await tool(enterprise.token, 'list_my_companies');
const route = spawnSync('npx', ['wrangler', 'd1', 'execute', 'AUTH_DB', remote ? '--remote' : '--local', '--command',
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

async function seedProduct(orgId, database) {
  const sharedUrl = process.env.NEON_URL;
  if (!sharedUrl) throw new Error('Use an ignored .dev.vars connector URL to seed the smoke product.');
  const url = new URL(sharedUrl);
  if (database === 'enterprise') url.pathname = '/stockroom_enterprise';
  const db = new pg.Client({ connectionString: url.toString() });
  await db.connect();
  try {
    await db.query('BEGIN');
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
    await db.query(`INSERT INTO categories (org_id, category_id, name) VALUES ($1,'cold-chain','Cold Chain') ON CONFLICT DO NOTHING`, [orgId]);
    for (const [id, name, description] of [
      ['vaccine-fridge', 'Vaccine Cold Chain Fridge', 'Refrigerated cold storage cabinet for vaccines, medicine and temperature sensitive stock'],
      ['thermal-box', 'Thermal Shipping Box', 'Insulated shipping box for transporting temperature sensitive goods'],
      ['cold-gel-pack', 'Cold Gel Pack', 'Reusable gel pack that keeps shipment boxes cold in transit'],
    ]) await db.query(`INSERT INTO products (org_id, product_id, category_id, name, catalog_price, description)
      VALUES ($1,$2,'cold-chain',$3,2500,$4) ON CONFLICT DO NOTHING`, [orgId, id, name, description]);
    await db.query('COMMIT');
  } catch (error) { await db.query('ROLLBACK'); throw error; } finally { await db.end(); }
}
async function loadPolicy(token, company) {
  const policy = JSON.parse(await readFile(new URL(`../policies/${company}.json`, import.meta.url), 'utf8'));
  for (const document of policy.documents) await tool(token, 'add_policy_document', document);
}
await loadPolicy(shared.token, 'shared');
await loadPolicy(enterprise.token, 'enterprise');
await seedProduct(shared.orgId, 'shared');
await seedProduct(enterprise.orgId, 'enterprise');
await tool(shared.token, 'index_product_descriptions', { limit: 32 });
await tool(enterprise.token, 'index_product_descriptions', { limit: 32 });
const sharedProducts = await tool(shared.token, 'find_products', { question: 'Something for keeping vaccines cold' });
const enterpriseProducts = await tool(enterprise.token, 'find_products', { question: 'Something for keeping vaccines cold' });
assert.ok(sharedProducts.products.some((product) => product.productId === 'vaccine-fridge'));
assert.ok(enterpriseProducts.products.some((product) => product.productId === 'vaccine-fridge'));
for (const code of ['vaccine-fridge', 'thermal-box', 'cold-gel-pack']) {
  const found = await tool(shared.token, 'find_products', { question: `Find product code ${code}` });
  assert.equal(found.products[0]?.productId, code);
  assert.equal(found.products[0]?.matchType, 'code');
}
await evaluate({ shared: shared.token, enterprise: enterprise.token });
console.log('Real-model retrieval and product search passed for both companies.');
