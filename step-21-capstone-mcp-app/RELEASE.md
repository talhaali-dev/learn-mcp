# Stockroom Inventory production release

Run these steps from the capstone folder.

1. Use a dedicated Neon project or branch with a migration owner and a restricted connector role. Apply the numbered business migrations in order and run `db/grant-connector.sql` with `psql -v connector=YOUR_CONNECTOR_ROLE` as the migration owner. Verify that the connector has neither superuser privileges nor `BYPASSRLS` and connect it through cache-disabled Hyperdrive.
2. Create a dedicated D1 database named `learn-mcp-step-21-auth`, an import queue named `learn-mcp-step-21-price-imports`, and its matching `-dlq` queue. The Worker deployment creates its Workflow and company usage Durable Object through the Wrangler bindings.
3. Provide `INVENTORY_D1_ID`, `INVENTORY_HYPERDRIVE_ID`, and `INVENTORY_PUBLIC_ORIGIN`. Provide `INVENTORY_SECRETS_FILE` pointing to a private Wrangler JSON secrets file containing separate generated `BETTER_AUTH_SECRET` and `CONFIRMATION_SECRET` values. If enabling billing, add `STRIPE_SECRET_KEY`, `STRIPE_PRO_PRICE`, `STRIPE_TEAM_PRICE`, and the signing secret for this installation’s `/billing/webhook` as `STRIPE_WEBHOOK_SECRET`. Use Stripe test-mode credentials and prices.
4. Run `npm ci`, `npm run typecheck`, `npm test`, and `npm run deploy -- --dry-run`. Run `npm run deploy` to migrate production D1 and publish the Worker. Check that an anonymous request to `/mcp` returns HTTP 401 with OAuth resource metadata and verify the two-company fixture through signed-in sessions.
5. Verify the Queue and Workflow happy paths, unauthorized approval denial, duplicate receipt handling, and Stripe test checkout and signed webhook processing. Use the [capstone prompts](evals/prompts.md) to run the manual checks in Claude and ChatGPT.

Record the Worker version ID and smoke results in `NOTES.md`. For a defective Worker update, run `npx wrangler rollback VERSION_ID --name learn-mcp-step-21`. Cloudflare version rollback handles Worker code and bindings. Design database migrations so the previous Worker can still use the schema, and restore or roll forward database changes separately if needed.
