import { readFile, writeFile } from 'node:fs/promises';
import { loadEnvFile } from 'node:process';
import { catalogStatus, materialize, score, validateCases } from './selection.mjs';

const suite = process.argv.includes('--dashboard') ? 'dashboard' : 'selection';
const outputFile = suite === 'dashboard' ? 'dashboard-results.md' : 'automated-results.md';
const cases = JSON.parse(await readFile(new URL(`./${suite}.json`, import.meta.url), 'utf8'));
validateCases(cases, suite);
if (process.argv.includes('--check')) {
  console.log(`Validated ${cases.length} eval cases without making network calls.`);
} else if (process.argv.includes('--worksheet')) {
  for (const item of cases) console.log(`${item.id} · ${item.prompt}\n  ${item.tool} → ${item.widget ?? 'text'}`);
} else {
  await run();
}

async function run() {
  try { loadEnvFile('.dev.vars'); } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Could not load the development settings.');
  }
  const { ANTHROPIC_API_KEY, ANTHROPIC_MODEL, EVAL_MCP_URL, EVAL_MCP_TOKEN, EVAL_REPORT_ID, EVAL_IMPORT_ID } = process.env;
  if (!ANTHROPIC_API_KEY) {
    console.log('Skipping Claude API evals because ANTHROPIC_API_KEY is not set.');
    return;
  }
  if (!ANTHROPIC_MODEL || !EVAL_MCP_URL || !EVAL_MCP_TOKEN)
    throw new Error('Set ANTHROPIC_MODEL, EVAL_MCP_URL, and EVAL_MCP_TOKEN for the staging run.');

  const endpoint = URL.parse(EVAL_MCP_URL);
  if (!endpoint || endpoint.protocol !== 'https:' || endpoint.pathname !== '/mcp'
    || endpoint.username || endpoint.password || endpoint.search || endpoint.hash)
    throw new Error('EVAL_MCP_URL must be the public HTTPS staging /mcp endpoint.');

  const catalogResponse = await fetch(endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
    headers: {
      authorization: `Bearer ${EVAL_MCP_TOKEN}`, 'content-type': 'application/json',
      accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/list',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientInfo': { name: 'stockroom-evals', version: '1.0.0' },
      'io.modelcontextprotocol/clientCapabilities': {},
    } } }),
  });
  if (!catalogResponse.ok) throw new Error(`Staging tool discovery failed (HTTP ${catalogResponse.status}).`);
  const tools = (await catalogResponse.json()).result?.tools;
  if (!Array.isArray(tools) || !tools.some((tool) => tool.annotations?.readOnlyHint))
    throw new Error('Staging did not return a read-only tool catalog.');
  const configs = Object.fromEntries(tools.filter((tool) => tool.annotations?.readOnlyHint)
    .map((tool) => [tool.name, { enabled: true }]));

  const rows = [];
  let passes = 0;
  for (const entry of cases) {
    const item = materialize(entry, { reportId: EVAL_REPORT_ID, importId: EVAL_IMPORT_ID });
    const widget = catalogStatus(item, tools);
    if (item.missing.length) {
      rows.push([item.id, 'Blocked', 'Fixture ID is missing', widget]);
      continue;
    }
    try {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000),
        headers: {
          'x-api-key': ANTHROPIC_API_KEY, 'content-type': 'application/json',
          'anthropic-version': '2023-06-01', 'anthropic-beta': 'mcp-client-2025-11-20',
        },
        body: JSON.stringify({
          model: ANTHROPIC_MODEL, max_tokens: 600,
          messages: [{ role: 'user', content: item.prompt }],
          mcp_servers: [{ type: 'url', name: 'stockroom', url: endpoint.href, authorization_token: EVAL_MCP_TOKEN }],
          tools: [{ type: 'mcp_toolset', mcp_server_name: 'stockroom', default_config: { enabled: false }, configs }],
        }),
      });
      if (!response.ok) {
        rows.push([item.id, 'Error', `Claude API HTTP ${response.status}`, widget]);
        if ([400, 401, 403, 404, 429].includes(response.status)) break;
        continue;
      }
      const body = await response.json();
      if (!Array.isArray(body.content)) throw new Error('Invalid Messages response.');
      const result = score(item, body.content, tools);
      passes += Number(result.pass);
      rows.push([item.id, result.pass ? 'Pass' : 'Fail', result.reason, result.widget]);
    } catch {
      rows.push([item.id, 'Error', 'Claude API response unavailable', widget]);
    }
  }
  const recorded = new Set(rows.map(([id]) => id));
  for (const item of cases) if (!recorded.has(item.id))
    rows.push([item.id, 'Not run', 'Run stopped after a Claude API error', catalogStatus(item, tools)]);

  const output = [
    '# Claude API selection results', '', `Run at ${new Date().toISOString()}. ${passes}/${cases.length} passed.`, '',
    'Widget status comes from staging metadata. App rendering is recorded in the manual results.', '',
    '| Case | Result | Detail | Widget metadata |', '| --- | --- | --- | --- |',
    ...rows.map((row) => `| ${row.join(' | ')} |`), '',
  ].join('\n');
  await writeFile(new URL(outputFile, import.meta.url), output);
  console.log(`Claude API evals passed ${passes}/${cases.length}. Results are in evals/${outputFile}.`);
  if (passes !== cases.length) process.exitCode = 1;
}
