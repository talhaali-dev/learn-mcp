# Step 07 implementation notes

- Live MCP URL: https://learn-mcp-step-07.growwithtalhaofficial.workers.dev/mcp
- Deployed 2026-12-01 after explicit authorization.
- OAuth discovery returned 200; an unauthenticated MCP request returned 401.
- `npm test`: 6 passed. `npm run typecheck`: passed.
- Restricted connector RLS check passed for nine shared sales tables; settings RLS passed in the shared and dedicated databases.
- Live smoke: OAuth sign-in, company selection, `list_my_companies`, `get_company_settings`, and `list_orders` passed for separate shared and enterprise companies. An enterprise settings update was present only in the dedicated database.
- Claude and ChatGPT screenshots are still needed for the learner submission.
