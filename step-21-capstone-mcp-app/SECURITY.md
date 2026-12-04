# Stockroom Inventory threat model

| Risk | Control | Evidence |
| --- | --- | --- |
| A request reads or updates another company’s records | OAuth resource validation and token-bound company, live D1 membership, transaction-local tenant context, forced row-level security and composite keys | Tenant integration test and two-company Worker smoke |
| A staff account or demoted manager approves an order | Write scope and current role checks on tool calls, repeated checks at consequential Workflow actions | Staff-denial smoke and background regression test |
| A removed importer continues changing prices | Check current manager membership before each pending row write | Background regression test changes membership between deliveries |
| A replay repeats a consequential action | Expiring HMAC state bound to actor, company, client, tool and normalized arguments; one-time nonce ledger; idempotent writes for receipts and applied queue rows | Worker smoke replays confirmation and receipt; background regression replays a completed queue message after a subsequent price edit |
| Catalog text attempts to give the model instructions | Treat business text as data in descriptions and tool summaries, render text through React, require user confirmation on protected actions | Review of tool metadata and widget rendering. Manual injection prompt in each real host is pending |
| A spoofed checkout return or webhook changes a plan | Test-mode keys only, same-origin login session and current manager check for checkout, signed and deduplicated webhooks with provider reconciliation, tenant-scoped plan records | Hosted test checkout opened and expired unpaid. A correctly signed test event returned HTTP 204 and a bad signature returned HTTP 400. Paid subscription activation is pending |
| A hostile client sends oversized or cross-origin requests | Request byte bound, host and Origin checks, strict input schemas, no-store caching for OAuth and MCP responses | Baseline transport smoke and schema unit tests |
| Credentials leak in the app or logs | Deploy via Worker secrets, bound private test credentials to local processes, avoid logging token, CSV, purchase lines, or card details | Checked local secret and generated-file ignore rules |

Use separate Development, Staging and Production Worker, D1, Hyperdrive, Neon, queue and Workflow resources. Configure a distinct confirmation secret and verify that the Hyperdrive connector role lacks `BYPASSRLS`. Stripe uses a separate test account and intentionally operates outside chat.
