# Stockroom Step 18 release runbook

| Environment | Worker | MCP endpoint | Neon branch |
| --- | --- | --- | --- |
| Development | `learn-mcp-step-18-dev` (local) | `http://localhost:8787/mcp` | `step-18`, branched from `step-17` |
| Staging | `learn-mcp-step-18-staging` | `https://learn-mcp-step-18-staging.growwithtalhaofficial.workers.dev/mcp` | `step-18-staging` |
| Production | `learn-mcp-step-18` | `https://learn-mcp-step-18.growwithtalhaofficial.workers.dev/mcp` | `step-18-production` |

## Provision each environment

1. Create the Step 18 Neon branches and keep the shared and enterprise databases separate within each branch. Start hosted environments with the schema and explicitly approved fixtures. Use schema-only branches or fresh databases if the parent contains tenant records or settings. Apply business migrations to fresh databases with `npm run migrate:all` using direct migration-owner URLs. For schema-only clones, compare the schema with the source and restore the verified `schema_migrations` ledger before running later migrations. Use the restricted `stockroom_connector` role for application and staging test connections. Keep owner URLs out of the Worker and CI. [Neon branching](https://neon.com/docs/introduction/branching)
2. In Cloudflare, provision one D1 auth database, two cache-disabled Hyperdrive configs, and one settings KV namespace per hosted environment. The Hyperdrive configs must point to the correct shared and enterprise databases on that environment's branch. Provision the order-import and events queues and their dead-letter queues using the names in [wrangler.jsonc](wrangler.jsonc). Wrangler registers the workflow and starts a separate Durable Object namespace on the first deploy for each Worker. Review the database hostnames, queue names, and binding IDs together before deploying. [Hyperdrive query caching](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/) · [Wrangler environments](https://developers.cloudflare.com/workers/wrangler/environments/)
3. The first release uses separate `workers.dev` hostnames for staging and production. To attach a production custom domain later, verify that the zone is active in the Worker account. To keep an external DNS provider authoritative, Cloudflare offers a Business or Enterprise partial CNAME setup. Cloudflare for SaaS can also accept external CNAME records through a separate active Cloudflare zone. Both paths require the HTTPS hostname to be registered at Cloudflare before using it as the OAuth issuer. [Cloudflare Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) · [Partial CNAME setup](https://developers.cloudflare.com/dns/zone-setups/partial-setup/) · [Cloudflare for SaaS](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/start/getting-started/)
4. For local development, copy `.dev.vars.example` to `.dev.vars` and fill it with local-only secrets and Step 18 development connector URLs. From this folder run `npx wrangler d1 migrations apply AUTH_DB --local` and `npm run dev`, then inspect the local `/mcp` endpoint before proceeding.

## Configure GitHub Actions

In your fork, create GitHub environments named `step-18-staging` and `step-18-production`. Restrict both to `main` and enable **Required reviewers** in production before adding production credentials. Disable administrator bypass if available. The first rollout starts from **Actions → Step 18 tests and release → Run workflow** on `main` with **Request production approval after staging gates pass** enabled. Reviewers should confirm the staging evidence before approving the production job. [GitHub deployment environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)

| Scope | Variables | Secrets |
| --- | --- | --- |
| Repository | `STEP18_BINDINGS_JSON` | |
| Each hosted environment | `CLOUDFLARE_ACCOUNT_ID` | `CLOUDFLARE_API_TOKEN`, `BETTER_AUTH_SECRET`, `CONFIRMATION_SECRET` |
| Staging | `ANTHROPIC_MODEL`, `EVAL_REPORT_ID`, `EVAL_IMPORT_ID` | `NEON_URL`, `ENTERPRISE_NEON_URL`, `ANTHROPIC_API_KEY`, `EVAL_MCP_TOKEN`, `EVAL_OTHER_MCP_TOKEN` |

Set `STEP18_BINDINGS_JSON` to this shape, with real Cloudflare IDs from the two environments.

```json
{
  "staging": {
    "d1": "<D1 UUID>",
    "sharedHyperdrive": "<shared Hyperdrive ID>",
    "enterpriseHyperdrive": "<enterprise Hyperdrive ID>",
    "settingsKv": "<KV namespace ID>"
  },
  "production": {
    "d1": "<D1 UUID>",
    "sharedHyperdrive": "<shared Hyperdrive ID>",
    "enterpriseHyperdrive": "<enterprise Hyperdrive ID>",
    "settingsKv": "<KV namespace ID>"
  }
}
```

The release script rejects reused binding IDs and missing Worker secrets, applies the selected environment's D1 migrations, and deploys with those secrets. Generate separate Better Auth and confirmation secrets for each environment. Scope each deployment credential to the Cloudflare account and zone permissions the release needs.

For first-time fixture setup, export the staging settings in a local shell and run `npm run deploy:staging`. Create a disposable company using OAuth on the staging domain. Seed representative catalog, sales and policy records in that company, run an order import and sales report, then save their IDs as staging variables. Use a current read-scoped access token for the fixture owner and a separate one from a second staging company with a distinct name. The MCP isolation check verifies the owner can read their report and import and the second company cannot. Refresh tokens before expiration and keep them in the staging environment. The workflow runs the 30 paid Claude API evals when the staging environment has an `ANTHROPIC_API_KEY` secret, and requires every case to pass. Without the key it skips that eval suite. Keep the staging OAuth issuer, tool catalog and fixtures reachable from Claude's API when enabling the evals.

## Release checklist

- [ ] Agree on the change summary and record the commit SHA and current production Worker version ID.
- [ ] Verify backwards compatibility for database schemas, queue messages, workflow state, secrets and Durable Objects while an older Worker might still run. Test migrations in staging first and record any database recovery separately from Worker rollback.
- [ ] Confirm the workflow passed type checking, Worker tests, Wrangler dry runs, retrieval fixtures, staging RLS and cross-company MCP checks. If the Claude API key is configured, check that the selection evals passed and record the artifact. Record the workflow run URL.
- [ ] Complete the [cross-client test plan](CROSS-CLIENT.md) on staging. Approve production only after reviewing those results.
- [ ] After production deploy, run the production connector smoke checks and confirm expected tenant data. Watch errors, authorization failures, latency, queue retries and workflow failures in Workers Logs and Traces. Record the deployed version, observed metrics, and the time the release was accepted.

### Gradual release after the first deployment

For a compatible application-only release, use the exact commit reviewed and tested on staging. With production approval, prepare the candidate via `npx wrangler versions upload --env production` using a local config with the production binding IDs filled in. Build the widget and skill bundles first. Keep the same approved bindings and secrets and use ordinary deployment for route changes or Durable Object migrations. Start at 10% candidate traffic and advance only when the release checks and monitoring pass.

```bash
npx wrangler versions deploy --env production PREVIOUS_VERSION@90 CANDIDATE_VERSION@10
npx wrangler versions deploy --env production CANDIDATE_VERSION@100
node scripts/check-release.mjs production
```

The workflow's production job performs a full deployment. For a gradual release, use the staging workflow result and record the production approval before running the version commands. [Cloudflare gradual deployments](https://developers.cloudflare.com/workers/versions-and-deployments/gradual-deployments/)

### Rollback rehearsal

1. On staging, deploy two compatible application versions, record both Cloudflare version IDs, and verify the newer version.
2. Run `npx wrangler rollback PREVIOUS_VERSION --env staging` and `node scripts/check-release.mjs staging`. Reconnect a test client and verify an authenticated sales read. Record the prior and restored IDs and the observed results.
3. Redeploy the current staging candidate to finish the rehearsal. For a production incident, select the known-good version with `--env production` and run the production checks. D1 and Neon changes, queue state and external side effects require their own recovery checks. [Cloudflare rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)

On December 3, 2026, staging served candidate `2e0820b7-2f0e-4994-bae0-049974bde22f` and passed OAuth discovery before switching back to `2cce4157-9cc6-467a-b52e-d5e2ef453af6`. Cloudflare confirmed 100% of staging traffic on the restored version. OAuth discovery, a signed-in sales read, and widget resource loading passed after rollback.
