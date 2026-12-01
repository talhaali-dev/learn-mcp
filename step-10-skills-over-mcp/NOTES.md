https://learn-mcp-step-10.growwithtalhaofficial.workers.dev/mcp

## Deployment

- Worker: `learn-mcp-step-10`
- Neon branch: `step-10`, created from `step-09`
- Shared and enterprise databases: migration `0008_company_playbook.sql` applied
- Cloudflare: separate D1, KV and cache-disabled shared and enterprise Hyperdrive resources

## Checks

- `npm run typecheck`: passed.
- `npm test`: 8 tests passed.
- `npm run verify:tenancy`: passed against both Step 10 Neon databases, including playbook row-level security.
- Live OAuth protected-resource discovery and sign-in: HTTP 200.
- Live unauthenticated `/mcp`: HTTP 401, as expected.

## Client checks

The skill flow still needs a signed-in check in Claude and ChatGPT. The MCP client support matrix currently marks ChatGPT Skills support as partial; check it again when testing each client.

The first signed-in review found no November sales rows for the connected company. The client used policy search for the playbook request; no company playbook rows had been saved. Step 10 now also exposes `get_company_playbook` as a direct tool so clients with partial skill support can report the current settings or the empty state correctly. An admin still needs to set the first playbook with `update_company_playbook`.

## Fictional sales data

The connected company now has an isolated, fictional review dataset for September–November 2026. The idempotent seed script is `db/seed-review-demo.mjs`; it requires that company's `ORG_ID` and the Step 10 connector URL. It adds four customers, four products and 12 orders without changing other companies' rows.

| Month | Orders | Revenue |
| --- | ---: | ---: |
| September 2026 | 3 | USD 4,550.00 |
| October 2026 | 4 | USD 7,510.00 |
| November 2026 | 5 | USD 10,975.00 |

`npm run check:review-demo` passed against the Step 10 shared database. It checked the sales summary query, five November orders and an unfiltered cross-tenant read.
