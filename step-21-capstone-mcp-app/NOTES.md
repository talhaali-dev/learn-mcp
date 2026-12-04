https://learn-mcp-step-21.growwithtalhaofficial.workers.dev/mcp

# Stockroom Inventory implementation spec

## Submission videos

- Client demo: https://www.loom.com/share/44006fe21b1549fabd0a98c77db77781
- Project defence: pending a separate recording that explains one tool end to end, a tenant-isolation decision, and one development change in the learner's own words.

## Product and acceptance

Stockroom Inventory helps staff at small distributors find shortages, prepare purchase orders, and record deliveries from Claude or ChatGPT. Managers review purchasing commitments and check operational totals. The initial scope assumes one stock location per company, whole units, and USD prices during the pilot. Northline Industrial Supply is the fictional client. The discovery assumptions are recorded in CLIENT.md. Transfers, accounting integration, and automated supplier dispatch are outside the proposed scope.

| User intent | MCP tools | In-chat view |
| --- | --- | --- |
| “What’s running low?” | `list_low_stock` supports pagination by SKU. Follow-on catalog lookup supports product and supplier search. | Stock table showing SKU, on hand, reorder point, and stock status |
| “Draft an order for these items” | `show_reorder_form` loads supplier and product choices. `create_purchase_order` saves a draft with a bounded set of line items. | Reorder form with quantity validation, estimated total, and submit feedback |
| “Review PO 42” | `get_purchase_order` displays a company-scoped order. Managers approve. Staff record deliveries for approved orders. | Purchase-order card showing state, lines, and receiving progress |
| “How is inventory looking?” | `get_inventory_kpis` returns low-stock count, items out of stock, and the count and value of open orders. | KPI dashboard with units and currency visible |

The widgets use shared React primitives for tables, fields, buttons, and status labels. Use compact shadcn-inspired styling with visible focus, responsive layouts, host light and dark themes, and explicit loading, empty, and error states. Widgets use standard MCP Apps resources and host-mediated tool calls. Every tool returns a concise text result for clients that render text.

## Data and permissions

```mermaid
flowchart LR
    Host["Claude or ChatGPT"] <-->|"MCP tools and widget resources"| Worker["Inventory Worker /mcp"]
    Worker -->|"OAuth and current membership"| Auth["Better Auth + D1"]
    Worker -->|"Tenant-scoped transaction"| Hyperdrive
    Hyperdrive --> Neon["Neon Postgres · forced row-level security"]
```

- Run stateless Streamable HTTP at `/mcp` with a module-level Cloudflare `createMcpHandler`. Reuse the Step 20 Better Auth flow with Inventory OAuth scopes and a fresh D1 database. The verified token selects the company. D1 membership is checked per request. Better Auth members are staff and admins or owners are managers.
- Store business data in a fresh Neon project or branch behind Hyperdrive with query caching disabled. Use a separate migration role and an application role without `BYPASSRLS`. All business keys and relationships include `org_id`. One transaction helper sets the tenant locally, and forced RLS enforces it for reads and writes.
- Normalize the schema into products, suppliers, supplier catalog entries, stock movements, purchase orders with lines, and company settings. The movement ledger is the source for on-hand stock. Keep prices in minor units. Snapshot each line's agreed price at order creation.
- Staff can read and draft orders. Managers approve. The pilot records one full receipt per order. A guarded state transition and stock movements commit together. Concurrent or repeated receipts can advance an approved order only once.
- Require scoped OAuth grants and current roles for each write. Consequential actions show a preview and require confirmation through stateless elicitation. The fallback uses a signed, expiring second call bound to actor, company, action, and arguments. Recheck authority before executing the confirmed action. Treat product, supplier, and order text as untrusted data in tool results.
- Capture request-correlated logs and traces for tool outcomes and database operations. Keep tokens, secrets, and business payloads out of telemetry.

## Extras selected for the fictional client

| Extra | Client requirement | Why a simpler approach falls short | Running cost to estimate |
| --- | --- | --- | --- |
| Queues | Northline receives three supplier price files a week, with around 250 lines each. | Larger uploads need resumable background processing and per-row feedback. Use durable import IDs, idempotent writes, a dead-letter queue, and membership checks before writes. | Queue operations per import and retry, Worker runtime, Neon writes and storage |
| Workflows | Approval can take until the next day. Managers need a follow-up marker after seven days without receipt. | A single tool call cannot wait across days with durable status and retries. Use a tenant envelope and recheck role before consequential steps. | Workflow requests, steps and persisted state, plus any delivery or notification costs |

Northline also needs self-serve test plans for the pilot. Billing tracks calls per company and hands off purchases to Stripe test Checkout in the browser. A signed webhook controls entitlement changes. The Free, Pro, and Team limits are 100, 2,000, and 10,000 calls per month. The USD 79 pilot quote is a scenario estimate. Stripe displays the configured test price before checkout.

| Omitted extra | Initial reason |
| --- | --- |
| Resources and starter prompts | Catalog and supplier information is directly accessible through tools. |
| Company SSO | Early customers can use first-party sign-in. |
| Dedicated enterprise database | Shared RLS meets the proposed customers’ isolation requirements. |
| Semantic retrieval | The product answers from structured records. If document Q&A enters scope, add pgvector retrieval with citations, abstention, and a CI question set. |
| KV caching | Read live stock from Neon and add caching only if measured demand justifies it. |
| Skills over MCP | The four workflows have explicit tools and screens. |
| Durable Objects | First release persists drafts in Postgres and has no strongly consistent per-user state requirement. |
| Tasks | Tools can return the Workflow's status or an import's progress directly. |
| Events | Staff can check order and import status inside chat. |
| Directory listing | Install the connector with the first client during handover. |

## Delivery and submission evidence

| Requirement | Evidence to attach |
| --- | --- |
| Fork synced, all capstone code committed and pushed, secrets excluded | Review the fork in GitHub Desktop, run the submission checklist, and keep only placeholders in `.dev.vars.example`. |
| Live Cloudflare Worker | Verify production `/mcp` and put its URL on the first line of this file. Keep staging and production bindings separate. Record CI checks and rollback steps. |
| Every core row and two justified extras | Link to code and tests for the requirements above. Record confirmed needs, alternatives and costs for the extras and the plain-tool fallback for any extension with limited support. |
| Tenant isolation | Seed two companies with matching identifiers and different data. Verify isolation of reads, writes, widgets, and background jobs. Add an enterprise company if dedicated databases enter scope. |
| Security and observability | Write `SECURITY.md` with a threat model and a test for each risk, including token audience, role changes, confirmation replay and injection in stored text. Show structured logs and traces in staging. |
| Automated and manual evaluation | Add unit, integration, and tenant tests. Record results for 25 stockroom staff and manager prompts in claude.ai, Claude Desktop, and ChatGPT, including expected tools and screens. |
| Screenshots | Commit `claude.png` and `chatgpt.png`, plus additional captures as needed, showing at least three distinct intent-selected screens in each client. Crop private details. |
| Handover | Add a Mermaid architecture diagram, setup for a new client, known limits and fallbacks, the three-minute demo script, and the monthly price with Cloudflare and Neon costs here. |
| Client validation | Create `CLIENT.md` with 30-minute discovery notes, a one-page proposal with boundaries and price, live demo feedback, and five client-authored acceptance tests with actual pass/fail outcomes. A real business or classmate can play the client. |
| Demo and defence | Link a demo of up to three minutes and a separate learner-recorded defence of up to ten minutes here. The defence covers a working app, one end-to-end tool, one isolation decision, and one change made during development. |
| Required reading | After reading “Sell the work, not the software” and the three pages that follow it, add a learner-authored paragraph on the first service, buyer, and price per result. |
| Tag and form | After collecting evidence, tag `step-21-done` in GitHub Desktop and push to the fork. Submit or update the form with the fork URL, last completed step, and live server URL. |

## Implementation order

1. Port Step 20's Worker, auth, transaction, telemetry, and widget infrastructure. Build the low-stock tool and widget and verify two-company isolation.
2. Add catalog and purchasing, the reorder form, purchase-order card, and KPIs. Test role boundaries, concurrent receipts, and the confirmation flow.
3. Implement Northline’s supplier import and order approval requirements, and cover retries and role changes.
4. Set up staging, CI/CD and rollback, run the 25-prompt evaluation, and verify production. Collect client acceptance and submission evidence.

## Low-stock development setup

- Install the locked dependencies with `npm ci`. Use `npm run typecheck`, `npm test`, and `npm run dev` from this folder. The local Worker uses its own Wrangler state. Apply D1 auth migrations with `npx wrangler d1 migrations apply AUTH_DB --local`.
- On a new Inventory development branch, apply the numbered SQL files in `db/migrations/` in order using a direct migration-role connection. Run `db/grant-connector.sql` with `psql -v connector=YOUR_CONNECTOR_ROLE` to give the separate connector role its required permissions. Use that role in `NEON_URL` in your local `.dev.vars`. Configure a capstone Hyperdrive binding before releasing.
- Create two test organizations in the local D1 auth database. On the dedicated test branch, apply `db/seed-stock.sql` via psql as the migration role, passing `-v company_a=FIRST_ORG_ID -v company_b=SECOND_ORG_ID` with the two D1 organization IDs. Run `npm run test:tenancy` using the test branch connector URL in `NEON_TEST_URL` and those IDs as `INVENTORY_COMPANY_A` and `INVENTORY_COMPANY_B`. The shared SKU `BX-100` should show eight and seventeen units respectively.

## Verification so far

- The widget build, Worker type check, and low-stock unit tests pass.
- A local PostgreSQL check ran the migration and fixtures under forced RLS, verified the two company counts, and confirmed that the tenant setting clears after a transaction.
- The local Worker completed OAuth sign-in and company selection for two fixture companies, served the stock widget resource, and returned the expected stock count to each connection. A request without a token received HTTP 401.
- All six widget resources loaded through the local MCP Worker. Chrome rendered each with fixture data.

### Production release

- Worker version `bfc2a373-7c44-488d-9026-b438f7c3b5c1` deployed with dedicated auth D1, cache-disabled Hyperdrive, supplier-import Queues, approval Workflow and company usage Durable Object.
- The production endpoint returned its OAuth challenge to an anonymous request and published protected-resource metadata for the live `/mcp` URL.
- The new Neon project has all three migrations. The connector role lacks superuser and `BYPASSRLS` privileges, and business tables enforce row-level security.
- The hosted import applied one price, reported three rejected rows and blocked a replayed confirmation. The other company's record for the same SKU kept its original price.
- In production, an invited staff account could submit a purchase order and could not approve it. A manager approved it through the Workflow. Two receipts produced only one increase of three units, with the second company's stock count unchanged.
- All six widget resources loaded through authenticated production MCP requests. The plan widget returned metered usage. The sign-in, sign-up and plans pages responded successfully.
- Stripe opened a test subscription checkout. The smoke test expired it unpaid and verified that the webhook accepted a correctly signed test event and rejected an invalid signature. Paid test subscription activation and the manual client evaluation are pending.
- Worker version `0b73362f-3248-4307-8173-a5da96406e18` published the web dashboard at `/` with company stats and manager-only staff controls.
- Worker version `705a3979-f8f2-4ad1-9f3f-2ff29bccd836` fixed native portal forms that were receiving HTTP 403 because browsers sent `Origin: null` under the previous referrer policy. Production company selection redirects to the Northline manager dashboard, and cross-origin submissions still receive HTTP 403.
- Worker version `8c5ee96b-050b-4e98-945a-eba7f31beb26` matches reorder queries by supplier and renders supplier and product choices inside the widget. Price imports show a CSV preview with a confirmation button and return a fresh preview when the fallback confirmation is stale. Write calls missing their OAuth scope return an authentication challenge.
- See [RELEASE.md](RELEASE.md) for deployment and rollback.

### Northline evidence and impact

| Requirement | Local evidence | Operational impact |
| --- | --- | --- |
| Queue import with separate row outcomes | One valid price updated and three invalid rows were reported in the actual local Queue run. The second company’s shared SKU price remained unchanged. PostgreSQL regression covered message replay, worker retries exhausting into the dead-letter path, and removal and demotion during a job. | Staff can upload a whole file and inspect exceptions while valid rows proceed. At the assumed volume, 13 files per month generate around 130 messages or 390 queue operations before retries. The assumed manual baseline is about 4 hours 20 minutes per month. Timed savings require an observed comparison. |
| Durable approval and receipt | A local Workflow advanced the order after the manager decision. Repeated receipt added three units only once. The PostgreSQL regression covered current manager and buyer checks and the overdue reminder write directly. | The buyer can leave chat while the order waits. Receipt and stock changes are traceable to one order and a late delivery appears in its card. The local test exercises the reminder write without waiting seven days. |
| Plan purchase and status | Production billing showed metered company usage, started a Stripe test checkout, and validated webhook signatures. | Managers have a clear path from the company plan widget to external checkout. A paid test subscription still needs an end-to-end activation run. |

Each normal small Queue message uses a write, read and delete. Workflow cost depends on request count, CPU, steps, and retained data. Track that usage together with database compute and storage before finalizing the quote. [Cloudflare Queues pricing](https://developers.cloudflare.com/queues/platform/pricing/) · [Cloudflare Workflows pricing](https://developers.cloudflare.com/workflows/reference/pricing/) · [Neon pricing](https://neon.com/pricing)

Run `npm run test:client` against a local Worker and a disposable migrated PostgreSQL database. Set `INVENTORY_TEST_ORIGIN` to the Worker origin when using a custom port and `INVENTORY_FIXTURE_DATABASE_URL` to the fixture writer connection. To run the background database regression, set that fixture URL and the restricted `INVENTORY_TEST_DATABASE_URL`, then run `npm test`. The browser-host checklist is in [evals/prompts.md](evals/prompts.md), and the controls are in [SECURITY.md](SECURITY.md).
