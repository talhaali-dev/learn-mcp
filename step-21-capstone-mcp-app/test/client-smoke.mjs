import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import pg from 'pg';

const base = process.env.INVENTORY_TEST_ORIGIN ?? 'http://localhost:8787';
assert.equal(new URL(base).hostname,'localhost','Use a disposable local Worker.');
assert.ok(process.env.INVENTORY_FIXTURE_DATABASE_URL,'Provide a disposable PostgreSQL fixture connection.');
const callback = 'http://127.0.0.1:9999/callback';
const clientMeta = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientInfo': { name: 'inventory-client-smoke', version: '1.0.0' },
  'io.modelcontextprotocol/clientCapabilities': {},
};

async function post(path, body, cookie) {
  return fetch(`${base}${path}`, { method: 'POST', headers: {
    'content-type': 'application/json', origin: base, ...(cookie ? { cookie } : {}),
  }, body: JSON.stringify(body), redirect: 'manual' });
}

async function connect(label, invitedBy, writeAccess = true) {
  const registered = await post('/api/auth/oauth2/register', {
    client_name: `Inventory smoke ${label}`, redirect_uris: [callback], application_type: 'native',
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
    scope: 'openid profile offline_access mcp:inventory:read' + (writeAccess ? ' mcp:inventory:write' : ''), state: 'smoke',
    code_challenge: challenge, code_challenge_method: 'S256', resource: `${base}/mcp`,
  })) authorize.searchParams.set(key, value);
  const first = await fetch(authorize, { redirect: 'manual' });
  assert.ok(first.status === 302 || first.status === 200);
  const signInLocation = first.status === 302 ? first.headers.get('location') : (await first.json()).url;
  const signInUrl = new URL(signInLocation, base);
  assert.equal(signInUrl.pathname, '/sign-in');
  const email = `inventory-${label}-${crypto.randomUUID()}@example.com`;
  const signup = await post('/api/auth/sign-up/email', {
    name: `Inventory smoke ${label}`, email, password: crypto.randomUUID() + 'Aa1!',
    oauth_query: signInUrl.search.slice(1),
  });
  assert.equal(signup.status, 200, `signup: ${await signup.clone().text()}`);
  const cookie = signup.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);
  const signedUp = await signup.json();
  const selectUrl = new URL(signedUp.url, base);
  assert.equal(selectUrl.pathname, '/select-organization');
  if (invitedBy) {
    const invite = await post('/api/auth/organization/invite-member', {
      email,role:'member',organizationId:invitedBy.orgId,
    }, invitedBy.cookie);
    assert.equal(invite.status,200,await invite.clone().text());
    const accepted = await post('/api/auth/organization/accept-invitation', {
      invitationId:(await invite.json()).id,
    }, cookie);
    assert.equal(accepted.status,200,await accepted.clone().text());
  }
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
  return { token, orgId, cookie };
}

async function rpc(session, method, params = {}, allowError = false) {
  const name = params.name ?? params.uri;
  const http = await fetch(base + '/mcp',{
    method:'POST',headers:{
      authorization:'Bearer ' + session.token,'content-type':'application/json',accept:'application/json, text/event-stream',
      'MCP-Protocol-Version':'2026-07-28','Mcp-Method':method,...(name ? { 'Mcp-Name':name } : {}),
    },
    body:JSON.stringify({ jsonrpc:'2.0',id:1,method,params:{ ...params,_meta:clientMeta } }),
  });
  assert.equal(http.status,200,await http.clone().text());
  const { result, error } = await http.json();
  assert.equal(error,undefined,JSON.stringify(error));
  if (!allowError) assert.equal(result.isError,undefined,JSON.stringify(result.content));
  return result;
}

const tool = (actor,name,args = {},allowError = false) =>
  rpc(actor,'tools/call',{ name,arguments:args },allowError).then((result) => allowError ? result : result.structuredContent);

async function confirmed(actor,name,args,answer) {
  const preview = await tool(actor,name,args);
  assert.equal(preview.confirmationRequired,true);
  const input = { ...args,confirmationToken:preview.confirmationToken,answer };
  const result = await tool(actor,name,input);
  const replay = await tool(actor,name,input,true);
  assert.equal(replay.isError,true);
  return result;
}

async function until(read,predicate,message) {
  for (let count=0;count<40;count++) {
    const result = await read();
    if (predicate(result)) return result;
    await wait(250);
  }
  throw new Error(message);
}

const a = await connect('northline');
const b = await connect('comparison',undefined,false);
const staff = await connect('staff',a);
assert.equal(staff.orgId,a.orgId);
const db = new pg.Client({ connectionString:process.env.INVENTORY_FIXTURE_DATABASE_URL });
await db.connect();
try {
  const sql = await readFile(new URL('../db/seed-stock.sql',import.meta.url),'utf8');
  for (const id of [a.orgId,b.orgId]) assert.match(id,/^[\w-]+$/);
  await db.query(sql.replaceAll(":'company_a'", "'" + a.orgId + "'").replaceAll(":'company_b'", "'" + b.orgId + "'"));
} finally {
  await db.end();
}

const catalog = await tool(a,'show_reorder_form',{ query:'NORTH' });
assert.equal(catalog.products.find(({ sku }) => sku === 'BX-100').price,149);
assert.equal((await tool(b,'show_reorder_form')).products.find(({ sku }) => sku === 'BX-100').price,227);
const priceFile = {
  supplier:'NORTH',csv:'sku,price_minor\nBX-100,173\nMISSING,120\nTP-300,invalid\nBX-100,500',
};
const missingScope = await tool(b,'start_price_import',priceFile,true);
assert.equal(missingScope.isError,true);
assert.match(missingScope._meta['mcp/www_authenticate'][0],/insufficient_scope.*mcp:inventory:write/);
const firstPreview = await tool(a,'start_price_import',{ ...priceFile,answer:'IMPORT' });
assert.deepEqual(firstPreview.importDraft,priceFile);
assert.equal(firstPreview.id,undefined);
const renewed = await tool(a,'start_price_import',{ ...priceFile,confirmationToken:'stale-preview',answer:'IMPORT' });
assert.deepEqual(renewed.importDraft,priceFile);
assert.ok(renewed.confirmationToken);
assert.notEqual(renewed.confirmationToken,firstPreview.confirmationToken);
assert.equal(renewed.id,undefined);
const imported = await tool(a,'start_price_import',{ ...priceFile,confirmationToken:renewed.confirmationToken,answer:'IMPORT' });
assert.equal((await tool(a,'start_price_import',{ ...priceFile,confirmationToken:renewed.confirmationToken,answer:'IMPORT' },true)).isError,true);
const completed = await until(() => tool(a,'get_price_import',{ importId:imported.id }),
  (job) => job.state === 'complete','The queue did not finish the import.');
assert.equal(completed.applied,1);
assert.deepEqual(completed.errors.map(({ row }) => row),[3,4,5]);
assert.equal((await tool(a,'show_reorder_form')).products.find(({ sku }) => sku === 'BX-100').price,173);
assert.equal((await tool(b,'show_reorder_form')).products.find(({ sku }) => sku === 'BX-100').price,227);
assert.equal((await tool(b,'get_price_import',{ importId:imported.id },true)).isError,true);
console.log('Queues: one applied, three rejected with row numbers, confirmation replay blocked, tenant B unchanged.');

const order = await tool(staff,'create_purchase_order',{ supplier:'NORTH',lines:[{ sku:'BX-100',quantity:3 }] });
assert.equal(order.total,519);
assert.equal((await tool(b,'get_purchase_order',{ orderId:order.id },true)).isError,true);
assert.equal((await tool(staff,'submit_purchase_order',{ orderId:order.id })).status,'approval_pending');
const denied = await tool(staff,'approve_purchase_order',{ orderId:order.id },true);
assert.equal(denied.isError,true);
assert.match(denied.content[0].text,/current manager/);
assert.ok((await tool(a,'get_inventory_kpis')).open > 0);
await confirmed(a,'approve_purchase_order',{ orderId:order.id },'APPROVE');
await until(() => tool(a,'get_purchase_order',{ orderId:order.id }),
  (value) => value.status === 'approved','The Workflow did not apply the manager decision.');
assert.equal((await confirmed(a,'receive_purchase_order',{ orderId:order.id },'RECEIVE')).status,'received');
assert.equal((await confirmed(a,'receive_purchase_order',{ orderId:order.id },'RECEIVE')).status,'received');
assert.equal((await tool(a,'list_low_stock')).rows.find(({ sku }) => sku === 'BX-100').onHand,11);
assert.equal((await tool(b,'list_low_stock')).rows.find(({ sku }) => sku === 'BX-100').onHand,17);
console.log('Workflows: approval persisted, event advanced the order, repeated full receipts added stock once, tenant B unchanged.');

const list = await rpc(a,'tools/list');
for (const name of ['list_low_stock','show_reorder_form','get_purchase_order','get_inventory_kpis','get_price_import','get_my_plan']) {
  const resource = list.tools.find((entry) => entry.name === name)?._meta.ui.resourceUri;
  assert.ok(resource);
  assert.match((await rpc(a,'resources/read',{ uri:resource })).contents[0].text,/<html>/);
}
const plan = await tool(a,'get_my_plan');
assert.equal(plan.plan,'free');
assert.ok(plan.used > 0);
assert.match(await (await fetch(base+'/billing')).text(), /Company plans/);
assert.match(await (await fetch(base+'/billing',{ headers:{ cookie:a.cookie } })).text(), /Stripe test checkout is unavailable/);
assert.equal((await post('/billing/checkout',{ plan:'pro',expectedCompany:b.orgId },a.cookie)).status,409);
assert.equal((await post('/billing/checkout',{ plan:'pro',expectedCompany:a.orgId },staff.cookie)).status,403);
assert.match(await (await fetch(base+'/sign-up')).text(), /Create your account/);
assert.match(await (await fetch(base+'/sign-in')).text(), /autocomplete="current-password"/);
console.log('All six widget resources load. Usage is counted. Plans, sign-in and sign-up pages are reachable.');

const html = async (path, cookie) => {
  const response = await fetch(base + path,{ headers:cookie ? { cookie } : {} });
  assert.equal(response.status,200);
  // no-referrer causes browser form submissions to send Origin: null.
  assert.equal(response.headers.get('referrer-policy'),'same-origin');
  return response.text();
};
const portal = (session,fields,origin = base) => fetch(base+'/portal/action',{
  method:'POST',redirect:'manual',headers:{ cookie:session.cookie,origin },body:new URLSearchParams(fields),
});
assert.match(await html('/'),/href="\/sign-in"/);
assert.match(await html('/',a.cookie),/Inventory overview/);
assert.match(await html('/',a.cookie),/Create invite link/);
assert.doesNotMatch(await html('/',staff.cookie),/Create invite link|Remove access/);

const address = `portal-${crypto.randomUUID()}@example.com`;
const inviteFields = { action:'invite',company:a.orgId,email:address };
assert.equal((await portal(staff,inviteFields)).status,403);
assert.equal((await portal(a,inviteFields,'https://example.net')).status,403);
assert.equal((await portal(a,{ ...inviteFields,company:b.orgId })).status,403);
assert.equal((await portal(a,inviteFields)).status,303);
const invitation = (await html('/',a.cookie)).match(/\/invite\?id=([\w-]+)/)?.[1];
assert.ok(invitation);
assert.match(await html('/invite?id='+invitation),/Create account/);

const signup = await post('/api/auth/sign-up/email',{ name:'Portal test buyer',email:address,password:crypto.randomUUID()+'Aa1!' });
assert.equal(signup.status,200);
const buyerCookie = signup.headers.get('set-cookie')?.split(';')[0];
assert.ok(buyerCookie);
assert.match(await html('/invite?id='+invitation,buyerCookie),/Accept invitation/);
const accept = await portal({ cookie:buyerCookie },{ action:'accept',invitation });
assert.equal(accept.status,303);
assert.match(await html('/',buyerCookie),/Inventory overview/);
const members = await fetch(base+'/api/auth/organization/list-members',{ headers:{ cookie:a.cookie } }).then(response => response.json());
const member = members.members.find(({ user }) => user.email === address);
assert.ok(member);
assert.equal((await portal(b,{ action:'remove',company:b.orgId,member:member.id })).status,404);
assert.equal((await portal(a,{ action:'remove',company:a.orgId,member:member.id })).status,303);
assert.doesNotMatch(await html('/',buyerCookie),/Inventory overview/);
assert.equal((await post('/api/auth/sign-out',{},buyerCookie)).status,200);
assert.match(await html('/',buyerCookie),/href="\/sign-in"/);
console.log('Portal: visitor sign-in, tenant dashboard, manager invite and staff removal, isolation, and sign-out passed.');
