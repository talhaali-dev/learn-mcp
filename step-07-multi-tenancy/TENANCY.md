# Step 07 tenancy decision

Stockroom uses one Worker and one verified, company-bound token per connection. A member reconnects to choose another company; no sales tool accepts a company ID. D1 holds Better Auth membership and the small database-routing registry. Neon holds business rows and company settings. Every business transaction sets `app.tenant_id` locally, and every business table forces row-level security (RLS).

| Model | Isolation | Cost | Migrations | Noisy neighbours | Backups and compliance |
| --- | --- | --- | --- | --- | --- |
| Shared schema with RLS | Every business row has `org_id`; RLS is the backstop | Lowest | One migration per shared database | Shared compute | Restore is shared; per-company export is needed |
| Schema per company | Separate namespaces, shared compute and connection role | Moderate | Repeat for each schema | Shared compute | Per-company export is easier, but backup remains shared |
| Database or project per company | Database permissions and resources add a boundary; a separate project gives compute isolation | Highest | Repeat every numbered migration for every database | Separate project removes compute contention | Independent restore and residency choices are possible with separate projects |

**Decision.** Shared customers use one Neon database with forced RLS. Enterprise customers use a dedicated database through `ENTERPRISE_HYPERDRIVE`. The current router supports one dedicated binding; add an explicit allowlisted binding and registry value for each additional enterprise database before onboarding another enterprise company. A dedicated database on the same Neon branch still shares compute. Use a separate project where compute isolation or residency is contractual.

## Data access inventory

| Surface | Boundary |
| --- | --- |
| Sales tools and schema reports | `resolveTenant()` checks current D1 membership; `forTenant()` routes and sets the company in one Neon transaction |
| Company settings | Neon RLS is the source of truth; Workers KV uses `org:<orgId>:settings` and a 60-second TTL; updates delete the key |
| Company and member tools | D1 queries use the verified user and company; admin actions use the current membership role |
| OAuth sign-in | The chosen organization is bound into the access token; another company requires reconnecting |
| Resources and prompts | This server exposes none. Add the same context and transaction boundary before adding either |
| Future objects, queues, workflows, tasks and events | `tenantObjectName()` and `TenantEnvelope` carry verified company and user identity; future consumers must recheck membership before consequential work |
| Logs | Log the `org:<orgId>` prefix and request ID; never log tokens, connection strings or sales rows |

## Provisioning and checks

The `step-07` Neon branch was created from `step-06`. It has the shared database plus `stockroom_enterprise`; migration `0006_company_settings.sql` was applied to both on 2026-12-01. D1, KV and both Hyperdrive resources have been provisioned in the linked Cloudflare account and their IDs are in `wrangler.jsonc`. The remote D1 migrations were applied and the Worker was deployed after explicit authorization. `PUBLIC_URL` points to the deployed Worker. `HYPERDRIVE` points to the Step 07 shared database and `ENTERPRISE_HYPERDRIVE` points to the dedicated database; query caching is disabled on both. Both use the `stockroom_connector` role, which lacks `BYPASSRLS`. Set the database URLs only as secrets or in ignored `.dev.vars`, never in this file.

Apply `migrations/0002_tenants.sql` to the Step 07 D1 database. Newly created organizations default to shared on their first authenticated MCP call. To enroll an enterprise organization, add its verified organization ID to `tenants` with tier `enterprise` and binding `ENTERPRISE_HYPERDRIVE` before its first call; do this through an operator migration, not a model-facing tool. An existing organization's tier can be changed only after its data has been moved and verified in the destination database. Keep a separate backup and rollback plan for that move.

`npm run migrate:all` runs numbered migrations on both databases when `NEON_URL` and `ENTERPRISE_NEON_URL` contain their *direct owner* URLs. `npm test` runs auth and tenant isolation tests. The test suite passed 6 tests on 2026-12-01, including foreign-company claims, demotion, removal, key separation and fail-closed enterprise routing. The shared database passed the restricted-connector RLS matrix for nine sales tables on 2026-12-01, and both databases passed the settings RLS check. A live OAuth and MCP smoke test passed for one shared and one enterprise company. The enterprise settings row was found only in the dedicated database. Manual Claude and ChatGPT client screenshots remain a learner submission task.

## Client checks after deployment

Connect two users in different companies through Claude and ChatGPT. As each, list orders and read settings. A member's settings update must return a 403-style tool error; an admin update should be visible only within that company. Reconnect as another company to switch. Ask for an order ID belonging to the other company and confirm it is absent. Confirm the route with a temporary read-only database identity query in each database, then remove that diagnostic tool. Save the client screenshots and results in `NOTES.md`.

Optional company OIDC sign-in belongs to Better Auth's SSO plugin. Step 04's OAuth connection authenticates the MCP client; the company's OIDC provider authenticates its staff. A user in two organizations must choose one at connection time, and the token stays bound to it.
