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
