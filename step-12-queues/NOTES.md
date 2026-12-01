https://learn-mcp-step-12.growwithtalhaofficial.workers.dev/mcp

## Deployment check

- Worker version: `3daaa9e9-1489-4564-a20d-c956f5b4538f`.
- `/sign-in` and OAuth protected-resource metadata returned HTTP 200.
- An unauthenticated `/mcp` request returned HTTP 401 with an OAuth challenge.
- Live OAuth sign-up and authenticated company, sales and widget MCP tools passed.
- The order-import queue has one producer and one consumer; its dead-letter queue has one consumer.
- The import smoke test passed against this step's Neon branch, including duplicate delivery, bad rows, removal and demotion.
- The live `bulk_import_orders` and `get_import_status` tools completed an import and reported its deliberately bad row.

## Still to check in clients

- Run an authenticated import in Claude and ChatGPT and save `claude.png` and `chatgpt.png`.
