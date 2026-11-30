import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

const metadata = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientInfo": { name: "step-02-test", version: "1.0.0" },
  "io.modelcontextprotocol/clientCapabilities": {},
};

async function callTool(name: string, args: Record<string, unknown>) {
  const response = await exports.default.fetch("http://localhost/mcp", {
    method: "POST",
    headers: {
      host: "localhost",
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": "tools/call",
      "Mcp-Name": name,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args, _meta: metadata },
    }),
  });
  expect(response.status, await response.clone().text()).toBe(200);
  return response.json() as Promise<{ result: { isError?: boolean; structuredContent?: Record<string, unknown>; content: Array<{ text: string }> } }>;
}

async function callMcp(method: string, params: Record<string, unknown> = {}) {
  const response = await exports.default.fetch("http://localhost/mcp", {
    method: "POST",
    headers: {
      host: "localhost",
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": method,
      ...(method === "resources/read" ? { "Mcp-Name": String(params.uri) } : {}),
      ...(method === "prompts/get" ? { "Mcp-Name": String(params.name) } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method, params: { ...params, _meta: metadata } }),
  });
  expect(response.status, await response.clone().text()).toBe(200);
  return response.json() as Promise<{ result?: Record<string, unknown>; error?: { code: number; message: string } }>;
}

it("lists and reads notes as resources, and offers the summary prompt", async () => {
  const created = await callTool("create_note", {
    accountName: "Acme Stores",
    body: "Wants 200 units by Friday. Call Maya before confirming price.",
    kind: "call",
  });
  const note = created.result.structuredContent?.note as { id: string; body: string };
  const uri = `note://${note.id}`;

  const templates = await callMcp("resources/templates/list");
  expect(templates.result?.resourceTemplates).toEqual(expect.arrayContaining([expect.objectContaining({ uriTemplate: "note://{id}" })]));

  const listed = await callMcp("resources/list");
  expect(listed.result?.resources).toEqual(expect.arrayContaining([expect.objectContaining({ uri, name: "Acme Stores (call)" })]));

  const read = await callMcp("resources/read", { uri });
  expect(read.result?.contents).toEqual(expect.arrayContaining([expect.objectContaining({ uri, text: expect.stringContaining(note.body) })]));

  const prompts = await callMcp("prompts/list");
  expect(prompts.result?.prompts).toEqual(expect.arrayContaining([expect.objectContaining({ name: "summarize_notes" })]));
  const prompt = await callMcp("prompts/get", { name: "summarize_notes", arguments: { tag: "Friday" } });
  expect(prompt.result?.messages).toEqual(expect.arrayContaining([expect.objectContaining({ content: expect.objectContaining({ text: expect.stringContaining("Friday") }) })]));

  await callTool("delete_note", { id: note.id, confirm: true });
  const missing = await callMcp("resources/read", { uri });
  expect(missing.error?.message).toContain(uri);
});

it("creates, lists, reads, and deletes a note through MCP", async () => {
  const created = await callTool("create_note", {
    accountName: "Karachi Foods",
    body: "Asked for a price list on Friday.",
    kind: "call",
  });
  expect(created.result.isError).toBeFalsy();
  const note = created.result.structuredContent?.note as { id: string; body: string };
  expect(note.body).toBe("Asked for a price list on Friday.");

  const listed = await callTool("list_notes", { limit: 10 });
  expect((listed.result.structuredContent?.notes as Array<{ id: string }>).some((item) => item.id === note.id)).toBe(true);

  const read = await callTool("get_note", { id: note.id });
  expect((read.result.structuredContent?.note as { body: string }).body).toBe(note.body);

  const deleted = await callTool("delete_note", { id: note.id, confirm: true });
  expect(deleted.result.structuredContent?.deletedId).toBe(note.id);

  const missing = await callTool("get_note", { id: note.id });
  expect(missing.result.isError).toBe(true);
  expect(missing.result.content[0].text).toContain("list_notes");
});

it("rejects invalid note input", async () => {
  const invalid = await callTool("create_note", { accountName: "", body: "", kind: "unknown" });
  expect(invalid.result.isError).toBe(true);
});
