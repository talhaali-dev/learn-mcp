import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';

const config = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
const environment = process.argv[2];
const origin = environment === 'development' ? config.vars.PUBLIC_URL : config.env[environment]?.vars.PUBLIC_URL;
assert.ok(origin, 'Choose development, staging or production.');

const discovery = '/.well-known/oauth-authorization-server';
const resource = '/.well-known/oauth-protected-resource';
const request = (path, options) => fetch(origin + path, {
  ...options, redirect: 'error', signal: AbortSignal.timeout(15_000),
});

// A newly enabled workers.dev route can briefly return 404 after Wrangler finishes.
let authServer = await request(discovery);
for (let attempt = 0; authServer.status === 404 && attempt < 5; attempt++) {
  await authServer.body?.cancel();
  await setTimeout(3_000);
  authServer = await request(discovery);
}
assert.equal(authServer.status, 200, 'OAuth discovery');
const { authorization_endpoint: authorization, token_endpoint: token } = await authServer.json();
assert.equal(new URL(authorization).origin, origin);
assert.equal(new URL(token).origin, origin);

const challenge = await request('/mcp', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'MCP-Protocol-Version': '2026-07-28',
    'Mcp-Method': 'tools/list',
  },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
});
assert.equal(challenge.status, 401, 'Unauthenticated MCP tool discovery');
assert.ok(challenge.headers.get('www-authenticate')?.includes(`${origin}${resource}`));

const metadata = await request(resource);
assert.equal(metadata.status, 200, 'OAuth protected resource metadata');
assert.equal((await metadata.json()).resource, `${origin}/mcp`);
console.log(`OAuth discovery and the MCP authorization challenge passed for ${environment}.`);
