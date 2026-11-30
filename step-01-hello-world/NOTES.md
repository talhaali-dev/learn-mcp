Live MCP URL: https://learn-mcp-step-01.growwithtalhaofficial.workers.dev/mcp

## What I built

A Cloudflare Worker serves a stateless MCP endpoint with `greet` and `get_time`. The MCP handler is shared, and it creates a new server with the same two tools for each request. `greet` requires a name. `get_time` accepts an IANA time zone and defaults to UTC.

## Run and check

From this folder, run `npm install`, `npm run typecheck`, `npm test`, and `npm run dev`. The local MCP URL is `http://localhost:8787/mcp`. Connect the MCP Inspector to that URL to list and call both tools. Run `npm run deploy` to publish the Worker to the account's `workers.dev` subdomain.

On 2026-11-30, the Workers runtime test passed 20 concurrent `greet` calls, and the typecheck passed. The deployed endpoint returned both tools from `tools/list` and successfully answered live `greet` and `get_time` calls.

ChatGPT also returned the Stockroom greeting for Talha and the time in Asia/Karachi from the connected server. The first screenshot is saved as `chatgpt-test.png`; the submission screenshot still needs the tool activity expanded and private browser tabs hidden.
