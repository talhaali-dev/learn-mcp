https://learn-mcp-step-15.growwithtalhaofficial.workers.dev/mcp

Step 15 is deployed as `learn-mcp-step-15`. Its Neon project is `summer-grass-91800237`, branch `step-15`, copied from `step-14`. Both `neondb` and `stockroom_enterprise` have migrations through `0012_sales_events.sql`.

Cloudflare's account limit of 10 Hyperdrive configurations prevented a Step 15 connector. This Worker uses the Step 15 `stockroom_connector` role through `NEON_URL` and `ENTERPRISE_NEON_URL` Worker secrets. The shared D1 auth database and settings KV are reused from Step 14. The account-specific `wrangler.deploy.jsonc` and local `.dev.vars` are ignored by Git; `wrangler.jsonc` contains placeholders for a learner's own account.

The Events extension advertises poll delivery. Webhook and push are not advertised. Clients without Events poll support can call `list_recent_events`; `set_event_subscriptions` stores a per-user inbox choice in `UserState`.

## Verification

- `npm run typecheck`: passed.
- `npm test`: 23 tests passed.
- `node --env-file=.dev.vars db/verify-tenancy.mjs`: shared and enterprise tenant checks passed.
- `node --env-file=.dev.vars db/verify-events.mjs`: event row-level security and duplicate recording passed in both databases.
- Public `/mcp` without a token: 401; OAuth discovery: 200.
- Authenticated live smoke: Events discovery, order creation, threshold crossing, poll, queued per-user inbox and `list_recent_events` passed.
