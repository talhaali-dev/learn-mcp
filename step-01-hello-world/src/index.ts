import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

function createServer(): McpServer {
  const server = new McpServer({ name: "stockroom-hello", version: "1.0.0" });

  server.registerTool(
    "greet",
    {
      description: "Greet a person by name. Use when the user asks for a greeting.",
      inputSchema: z.object({ name: z.string().trim().min(1).max(100) }),
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async ({ name }) => ({
      content: [{ type: "text", text: `Hello, ${name}! Welcome to Stockroom.` }],
      structuredContent: { greeting: `Hello, ${name}! Welcome to Stockroom.` },
    }),
  );

  server.registerTool(
    "get_time",
    {
      description: "Return the current time in an optional IANA time zone. Use for time questions.",
      inputSchema: z.object({ timezone: z.string().trim().min(1).max(100).optional() }),
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async ({ timezone }) => {
      const zone = timezone ?? "UTC";
      try {
        const time = new Intl.DateTimeFormat("en-US", {
          timeZone: zone,
          dateStyle: "full",
          timeStyle: "long",
        }).format(new Date());
        return {
          content: [{ type: "text", text: `Current time in ${zone}: ${time}` }],
          structuredContent: { timezone: zone, time },
        };
      } catch (error) {
        if (error instanceof RangeError) {
          return {
            isError: true,
            content: [{ type: "text", text: `Unknown time zone: ${zone}. Use an IANA name such as Asia/Karachi.` }],
          };
        }
        throw error;
      }
    },
  );

  return server;
}

// The handler is shared, while its factory creates a fresh server for each request.
const handleMcp = createMcpHandler(createServer, { route: "/mcp" });

export default {
  fetch(request, env, context) {
    return handleMcp(request, env, context);
  },
} satisfies ExportedHandler<Env>;
