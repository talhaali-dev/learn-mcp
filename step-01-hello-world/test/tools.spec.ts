import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

const metadata = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientInfo": { name: "step-01-test", version: "1.0.0" },
  "io.modelcontextprotocol/clientCapabilities": {},
};

function callTool(id: number, name: string, args: Record<string, string>) {
  return exports.default.fetch("http://localhost/mcp", {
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
      id,
      method: "tools/call",
      params: { name, arguments: args, _meta: metadata },
    }),
  });
}

it("keeps concurrent greetings separate", async () => {
  const names = Array.from({ length: 20 }, (_, index) => `Person ${index}`);
  const responses = await Promise.all(names.map((name, index) => callTool(index, "greet", { name })));

  for (const [index, response] of responses.entries()) {
    const body = await response.text();
    expect(response.status, body).toBe(200);
    expect(body).toContain(`Hello, ${names[index]}!`);
  }
});

it("returns the time in the requested zone", async () => {
  const response = await callTool(21, "get_time", { timezone: "Asia/Karachi" });
  const body = await response.text();
  expect(response.status, body).toBe(200);
  expect(body).toContain("Asia/Karachi");
});
