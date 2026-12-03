import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const config = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
const endpoint = config.env.staging.vars.PUBLIC_URL + '/mcp';
const { EVAL_MCP_TOKEN, EVAL_OTHER_MCP_TOKEN, EVAL_REPORT_ID, EVAL_IMPORT_ID } = process.env;

assert.ok(EVAL_MCP_TOKEN && EVAL_OTHER_MCP_TOKEN, 'Provide two staging OAuth tokens.');
assert.ok(EVAL_MCP_TOKEN !== EVAL_OTHER_MCP_TOKEN, 'Use separate company connections.');
assert.ok(EVAL_REPORT_ID && EVAL_IMPORT_ID, 'Provide the staging report and import fixtures.');

async function call(token, name, args) {
  const response = await fetch(endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2026-07-28',
      'Mcp-Method': 'tools/call',
      'Mcp-Name': name,
    },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name, arguments: args, _meta: {
        'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        'io.modelcontextprotocol/clientInfo': { name: 'stockroom-staging-tenancy', version: '1.0.0' },
        'io.modelcontextprotocol/clientCapabilities': {},
      } },
    }),
  });
  assert.equal(response.status, 200, `${name} HTTP status`);
  const { result, error } = await response.json();
  assert.ok(!error && result, `${name} must return an MCP tool result`);
  return result;
}

async function connectedCompany(token) {
  const result = await call(token, 'list_my_companies', {});
  assert.ok(!result.isError, 'The staging token must list its companies.');
  const company = result.structuredContent?.companies?.find(({ connected }) => connected === 1);
  assert.ok(company?.name, 'The staging token must have a connected company.');
  return company.name;
}

const ownerCompany = await connectedCompany(EVAL_MCP_TOKEN);
const otherCompany = await connectedCompany(EVAL_OTHER_MCP_TOKEN);
assert.ok(ownerCompany !== otherCompany, 'Use staging companies with distinct names.');

for (const { tool, key, id, negative } of [
  { tool: 'get_report_status', key: 'reportId', id: EVAL_REPORT_ID, negative: 'Report not found for this user and company.' },
  { tool: 'get_import_status', key: 'importId', id: EVAL_IMPORT_ID, negative: 'Import not found for this user and company.' },
]) {
  const args = { [key]: id };
  const own = await call(EVAL_MCP_TOKEN, tool, args);
  assert.ok(!own.isError && own.structuredContent?.[key] === id, `${tool}: fixture owner must see its own record`);
  const other = await call(EVAL_OTHER_MCP_TOKEN, tool, args);
  assert.ok(other.isError && other.content?.some(({ text }) => text === negative) && !other.structuredContent,
    `${tool}: another company must receive a tenant-scoped not-found result`);
}

console.log('Staging report and import fixtures were visible to their owner and hidden from another company.');
