import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { materialize, score, validateCases } from './selection.mjs';

const cases = JSON.parse(await readFile(new URL('./selection.json', import.meta.url), 'utf8'));
const catalog = [{
  name: 'list_orders', annotations: { readOnlyHint: true },
  inputSchema: { properties: { limit: { default: 20 } } },
  _meta: { ui: { resourceUri: 'ui://stockroom/orders' } },
}];
const use = { type: 'mcp_tool_use', id: 'call-1', server_name: 'stockroom', name: 'list_orders', input: { limit: 5 } };
const result = { type: 'mcp_tool_result', tool_use_id: 'call-1', is_error: false };

test('validates the fixture set and resolves supplied demo IDs', () => {
  validateCases(cases);
  assert.deepEqual(materialize(cases[28], {}).missing, ['reportId']);
  const reportId = '3d9609af-a5d7-4cec-b87e-783586cb7d91';
  const resolved = materialize(cases[28], { reportId });
  assert.deepEqual(resolved.arguments, { reportId });
  assert.ok(resolved.prompt.includes(reportId));
});

test('scores the first tool, arguments, successful result, and widget contract independently', () => {
  const item = cases[3];
  assert.equal(score(item, [use, result], catalog).pass, true);
  assert.equal(score(item, [{ ...use, name: 'find_products' }, use, result], catalog).pass, false);
  assert.equal(score(item, [{ ...use, input: { limit: 4 } }, result], catalog).pass, false);
  assert.equal(score(item, [use, { ...result, is_error: true }], catalog).pass, false);
  assert.equal(score({ ...item, widget: null }, [use, result], catalog).pass, false);
});

test('allows omitted optional settings and explicitly passed defaults', () => {
  const item = { ...cases[3], arguments: {} };
  assert.equal(score(item, [{ ...use, input: {} }, result], catalog).pass, true);
  assert.equal(score(item, [{ ...use, input: { limit: 20 } }, result], catalog).pass, true);
  assert.equal(score(item, [{ ...use, input: { limit: 20, unrelated: true } }, result], catalog).pass, false);
});
