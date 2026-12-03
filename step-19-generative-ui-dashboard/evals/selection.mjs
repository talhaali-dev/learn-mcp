import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';

export function validateCases(cases, suite = 'selection') {
  const dashboard = suite === 'dashboard';
  assert.equal(cases.length, dashboard ? 20 : 30);
  const ids = new Set();
  for (const item of cases) {
    assert.match(item.id, dashboard ? /^dashboard-\d{2}$/ : /^sales-\d{2}$/);
    assert.ok(!ids.has(item.id), 'Case IDs must be unique.');
    ids.add(item.id);
    assert.ok(['staff', 'manager'].includes(item.role));
    assert.ok(item.prompt.trim());
    assert.match(item.tool, /^[a-z_]+$/);
    assert.ok(item.arguments && !Array.isArray(item.arguments) && typeof item.arguments === 'object');
    assert.ok(item.widget === null || /^ui:\/\/stockroom\//.test(item.widget));
  }
}

// Keep conversational wording flexible while checking the important input terms.
export function materialize(item, fixtures) {
  const missing = new Set();
  function expand(value) {
    if (typeof value !== 'string') return value;
    return value.replace(/\{\{(reportId|importId)\}\}/g, (placeholder, key) => {
      const id = fixtures[key];
      if (typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return id;
      missing.add(key);
      return placeholder;
    });
  }
  const prompt = expand(item.prompt);
  const args = Object.fromEntries(Object.entries(item.arguments).map(([key, value]) => [key, expand(value)]));
  return { ...item, prompt, arguments: args, missing: [...missing] };
}

export function catalogStatus(item, tools) {
  const offered = tools.find(({ name }) => name === item.tool);
  if (!offered?.annotations?.readOnlyHint) return 'tool unavailable as read-only';
  if ((offered._meta?.ui?.resourceUri ?? null) !== item.widget) return 'widget metadata mismatch';
  const schema = offered.inputSchema;
  const expected = { ...item.arguments, ...Object.fromEntries(Object.keys(item.textArguments ?? {}).map((key) => [key, 'text'])) };
  if (!schema || schema.required?.some((key) => !(key in expected))) return 'required argument missing';
  for (const [key, value] of Object.entries(expected)) {
    const property = schema.properties?.[key];
    if (!property || (property.enum && !property.enum.includes(value))) return 'argument absent from tool schema';
  }
  return item.widget ? 'declared' : 'none expected';
}

export function score(item, content, tools, server = 'stockroom') {
  const widget = catalogStatus(item, tools);
  const first = content.find((block) => block.type === 'mcp_tool_use');
  if (!first) return { pass: false, reason: 'No MCP tool call', widget };
  if (first.server_name !== server || first.name !== item.tool)
    return { pass: false, reason: 'First tool differs from expected', widget };

  const actual = first.input ?? {};
  const expectedKeys = new Set([...Object.keys(item.arguments), ...Object.keys(item.textArguments ?? {})]);
  const schemaProperties = tools.find((tool) => tool.name === item.tool)?.inputSchema?.properties ?? {};
  const unexpected = Object.keys(actual).some((key) =>
    !expectedKeys.has(key) && (!Object.hasOwn(schemaProperties[key] ?? {}, 'default')
      || !isDeepStrictEqual(actual[key], schemaProperties[key].default)));
  const wrongValue = Object.entries(item.arguments).some(([key, value]) => !isDeepStrictEqual(actual[key], value));
  const missingTerms = Object.entries(item.textArguments ?? {}).some(([key, terms]) =>
    typeof actual[key] !== 'string' || terms.some((term) => !actual[key].toLowerCase().includes(term.toLowerCase())));
  if (unexpected || wrongValue || missingTerms) return { pass: false, reason: 'Arguments differ from expected', widget };

  const result = content.find((block) => block.type === 'mcp_tool_result' && block.tool_use_id === first.id);
  if (!result || result.is_error !== false) return { pass: false, reason: 'Matching tool result missing or failed', widget };
  if (!['declared', 'none expected'].includes(widget)) return { pass: false, reason: 'Widget catalog check failed', widget };
  return { pass: true, reason: 'Tool and arguments matched', widget };
}
