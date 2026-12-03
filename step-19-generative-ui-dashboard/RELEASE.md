# Stockroom Step 19 release runbook

| Environment | Worker | MCP endpoint | Neon branch |
| --- | --- | --- | --- |
| Development | `learn-mcp-step-19-dev` (local) | `http://localhost:8787/mcp` | `step-19`, branched from `step-18` |
| Staging | `learn-mcp-step-19-staging` | `https://learn-mcp-step-19-staging.growwithtalhaofficial.workers.dev/mcp` | `step-19-staging` |
| Production | `learn-mcp-step-19` | `https://learn-mcp-step-19.growwithtalhaofficial.workers.dev/mcp` | `step-19-production` |

## Provision each environment

1. Create the Step 19 Neon branches and keep the shared and enterprise databases separate within each branch. Start hosted environments with the schema and explicitly approved fixtures. Use schema-only branches or fresh databases if the parent contains tenant records or settings. Apply business migrations to fresh databases with `npm run migrate:all` using direct migration-owner URLs. For schema-only clones, compare the schema with the source and restore the verified `schema_migrations` ledger before running later migrations. Use the restricted `stockroom_connector` role for application and staging test connections. Keep owner URLs out of the Worker and CI. [Neon branching](https://neon.com/docs/introduction/branching)
2. In Cloudflare, provision one D1 auth database, two cache-disabled Hyperdrive configs, and one settings KV namespace per hosted environment. The Hyperdrive configs must point to the correct shared and enterprise databases on that environment's branch. Provision the order-import and events queues and their dead-letter queues using the names in [wrangler.jsonc](wrangler.jsonc). Wrangler registers the workflow and starts a separate Durable Object namespace on the first deploy for each Worker. Review the database hostnames, queue names, and binding IDs together before deploying. [Hyperdrive query caching](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/) · [Wrangler environments](https://developers.cloudflare.com/workers/wrangler/environments/)
3. The first release uses separate `workers.dev` hostnames for staging and production. To attach a production custom domain later, verify that the zone is active in the Worker account. To keep an external DNS provider authoritative, Cloudflare offers a Business or Enterprise partial CNAME setup. Cloudflare for SaaS can also accept external CNAME records through a separate active Cloudflare zone. Both paths require the HTTPS hostname to be registered at Cloudflare before using it as the OAuth issuer. [Cloudflare Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) · [Partial CNAME setup](https://developers.cloudflare.com/dns/zone-setups/partial-setup/) · [Cloudflare for SaaS](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/start/getting-started/)
4. For local development, copy `.dev.vars.example` to `.dev.vars` and fill it with local-only secrets and Step 19 development connector URLs. From this folder run `npx wrangler d1 migrations apply AUTH_DB --local` and `npm run dev`, then inspect the local `/mcp` endpoint before proceeding.

## Configure a release

The [Step 19 GitHub Actions workflow](../.github/workflows/step-19-release.yml) uses the fork’s existing staging and production environment protections and Cloudflare API credential. Set separate `STEP19_BETTER_AUTH_SECRET` and `STEP19_CONFIRMATION_SECRET` secrets in each environment. Set `STEP19_NEON_URL` and `STEP19_ENTERPRISE_NEON_URL` in staging for the branch’s restricted roles. Set each hosted origin in `wrangler.jsonc` to the account’s Worker hostname.

Set `STEP19_BINDINGS_JSON` to this shape, with real Cloudflare IDs from the two environments.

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

Run `npm run test:release` to check both configuration bundles. Changes merged to `main` deploy to staging and run an authenticated dashboard smoke check. To release production, dispatch **Step 19 tests and release** on `main` with **Request production approval after staging gates pass** enabled. Review the staging results and the [dashboard acceptance checks](evals/client-results.md) before the protected production job is approved.

## Release checklist

- [ ] Agree on the change summary and record the commit SHA and current production Worker version ID.
- [ ] Verify backwards compatibility for database schemas, queue messages, workflow state, secrets and Durable Objects while an older Worker might still run. Test migrations in staging first and record any database recovery separately from Worker rollback.
- [ ] Confirm type checking, Worker tests, Wrangler dry runs, retrieval fixtures, staging RLS and cross-company MCP checks.
- [ ] Complete the [dashboard acceptance checks](evals/client-results.md) on staging before deploying to production.
- [ ] After production deploy, run the production connector smoke checks and confirm expected tenant data. Watch errors, authorization failures, latency, queue retries and workflow failures in Workers Logs and Traces. Record the deployed version, observed metrics, and the time the release was accepted.

### Gradual release after the first deployment

For a compatible application-only release, use the exact commit reviewed and tested on staging. With production approval, prepare the candidate via `npx wrangler versions upload --env production` using a local config with the production binding IDs filled in. Build the widget and skill bundles first. Keep the same approved bindings and secrets and use ordinary deployment for route changes or Durable Object migrations. Start at 10% candidate traffic and advance only when the release checks and monitoring pass.

```bash
npx wrangler versions deploy --env production PREVIOUS_VERSION@90 CANDIDATE_VERSION@10
npx wrangler versions deploy --env production CANDIDATE_VERSION@100
node scripts/check-release.mjs production
```

[Cloudflare gradual deployments](https://developers.cloudflare.com/workers/versions-and-deployments/gradual-deployments/)

### Rollback rehearsal

1. On staging, deploy two compatible application versions, record both Cloudflare version IDs, and verify the newer version.
2. Run `npx wrangler rollback PREVIOUS_VERSION --env staging` and `node scripts/check-release.mjs staging`. Reconnect a test client and verify an authenticated sales read. Record the prior and restored IDs and the observed results.
3. Redeploy the current staging candidate to finish the rehearsal. For a production incident, select the known-good version with `--env production` and run the production checks. D1 and Neon changes, queue state and external side effects require their own recovery checks. [Cloudflare rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)
