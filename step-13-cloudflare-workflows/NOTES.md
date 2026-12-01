https://learn-mcp-step-13.growwithtalhaofficial.workers.dev/mcp

## Deployment check

- Worker version: `e18e42f4-48e5-4afb-a47f-ac8f7cc86d32`.
- `/sign-in` and OAuth protected-resource metadata returned HTTP 200.
- An unauthenticated `/mcp` request returned HTTP 401 with an OAuth challenge.
- Live OAuth sign-up and authenticated company, sales and widget MCP tools passed.
- The order-import queue and dead-letter queue have their expected consumer triggers.
- The `learn-mcp-step-13-sales-report` Workflow is registered.
- The report smoke test passed against this step's Neon branch, including publication, approver demotion and starter removal.
- The live import tools completed an import and reported its deliberately bad row.
- The live report tools started a Workflow, reached manager approval, accepted approval and published the report.

## Still to check in clients

- Start, check and approve a report in Claude and ChatGPT; save `claude.png` and `chatgpt.png`.
