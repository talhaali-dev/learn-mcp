import assert from 'node:assert/strict';
import { createInterface } from 'node:readline/promises';
import { readFile } from 'node:fs/promises';

const token = process.env.MCP_TOKEN;
const company = process.env.POLICY_SET;
if (!token || !['shared', 'enterprise'].includes(company))
  throw new Error('Set MCP_TOKEN to an admin token and POLICY_SET to shared or enterprise.');
const config = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
const base = config.vars.PUBLIC_URL;
const policy = JSON.parse(await readFile(new URL(`../policies/${company}.json`, import.meta.url), 'utf8'));
const meta = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientInfo': { name: 'step-17-embed', version: '1.0.0' },
  'io.modelcontextprotocol/clientCapabilities': {},
};
async function tool(name, args = {}) {
  const response = await fetch(`${base}/mcp`, { method: 'POST', headers: {
    authorization: `Bearer ${token}`, 'content-type': 'application/json',
    accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2026-07-28',
    'Mcp-Method': 'tools/call', 'Mcp-Name': name,
  }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name, arguments: args, _meta: meta } }) });
  if (!response.ok) throw new Error(`${name} returned HTTP ${response.status}`);
  const result = (await response.json()).result;
  if (result?.isError) throw new Error(`${name}: ${result.content?.[0]?.text ?? 'unknown error'}`);
  return result.structuredContent;
}
const connected = (await tool('list_my_companies')).companies.find((item) => item.connected);
assert.equal(connected?.tier, company, 'The token must be connected to the selected company tier.');
const terminal = createInterface({ input: process.stdin, output: process.stdout });
try {
  for (const document of policy.documents) {
    const preview = await tool('add_policy_document', document);
    const answer = await terminal.question(`${preview.message} `);
    if (answer !== 'REPLACE') throw new Error('Policy replacement cancelled.');
    await tool('add_policy_document', { ...document, confirmationToken: preview.confirmationToken, answer });
    console.log(`Embedded ${company}/${document.documentId}`);
  }
} finally {
  terminal.close();
}
const indexed = await tool('index_product_descriptions', { limit: 32 });
console.log(`Indexed ${indexed.indexed} products.`);
