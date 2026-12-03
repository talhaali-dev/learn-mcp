import { readFile } from 'node:fs/promises';

const config = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
const base = process.env.PUBLIC_URL ?? config.vars.PUBLIC_URL;
const questions = JSON.parse(await readFile(new URL('./retrieval.json', import.meta.url), 'utf8'));
const meta = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientInfo': { name: 'step-09-real-eval', version: '1.0.0' },
  'io.modelcontextprotocol/clientCapabilities': {},
};
export async function evaluate(tokens) {
  let found = 0;
  let abstained = 0;
  const failures = [];
  for (const item of questions) {
    const token = tokens[item.company];
    if (!token) throw new Error(`Missing ${item.company} MCP token.`);
    const response = await fetch(`${base}/mcp`, { method: 'POST', headers: {
      authorization: `Bearer ${token}`, 'content-type': 'application/json',
      accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2026-07-28',
      'Mcp-Method': 'tools/call', 'Mcp-Name': 'search_sales_policy',
    }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'search_sales_policy', arguments: { question: item.question }, _meta: meta } }) });
    if (!response.ok) throw new Error(`Search returned HTTP ${response.status}`);
    const result = (await response.json()).result;
    if (result?.isError) throw new Error(`Search failed: ${result.content?.[0]?.text ?? 'unknown error'}`);
    const data = result.structuredContent;
    if (item.abstain ? data.abstained : data.passages.some((passage) =>
      passage.documentId === item.documentId && passage.line === item.line)) {
      if (item.abstain) abstained++; else found++;
    } else failures.push(`${item.company}: ${item.question}`);
  }
  console.log(`Real-model retrieval: ${found}/10 found in top three, ${abstained}/2 correct abstentions.`);
  if (failures.length) throw new Error(`Retrieval misses:\n${failures.join('\n')}`);
  return { found, abstained };
}
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  await evaluate({ shared: process.env.MCP_TOKEN_SHARED, enterprise: process.env.MCP_TOKEN_ENTERPRISE });
}
