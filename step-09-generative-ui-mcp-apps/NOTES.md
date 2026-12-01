# Step 09 implementation notes

- Live MCP URL: https://learn-mcp-step-09.growwithtalhaofficial.workers.dev/mcp
- The `step-09` Neon branch was created from `step-08`. Shared and enterprise databases use a Step 09 connector role password and separate Hyperdrive configurations. D1 and KV are also separate from Step 08.
- `npm run typecheck`: passed. `npm test`: 6 tests passed, including the widget metadata and HTML resource checks. `npm run verify:tenancy`: passed in shared and enterprise databases.
- `npm run smoke:widgets`: authenticated live tool and resource checks passed. OAuth discovery returned 200 and an unauthenticated MCP call returned 401.
- Widget payloads are self-contained and use only MCP Apps APIs. The generated HTML is built by `npm run build:widgets` and is not committed.
- Try these prompts in Claude and ChatGPT after connecting the live MCP URL:
  1. “Show me my recent orders in a table.”
  2. “Chart sales by month for my company.”
  3. “Open a form to enter a new order.”
- The ChatGPT orders table rendered with the seeded company data in a local screenshot. The screenshot still needs cropping to remove personal chat titles before committing it as `chatgpt.png`. Claude rendering, theme and form callback checks, the `claude.png` screenshot, and final submission remain to be done.
