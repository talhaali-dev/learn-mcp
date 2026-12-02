https://learn-mcp-step-14.growwithtalhaofficial.workers.dev/mcp

Step 14 is deployed as `learn-mcp-step-14`. The Workflow is `learn-mcp-step-14-sales-report`.

## Database

Neon project `summer-grass-91800237`, branch `step-14`. The original project's branch limit prevented a child of `step-13`, so the Step 13 schema and tenant data were copied into this new project. The shared and enterprise databases both have migrations through `0011_report_tasks.sql`. Five existing company routes were checked; their shared database rows were copied and counted per company. Existing Step 13 branches remain intact.

The account's Hyperdrive limit allowed one new configuration. The shared route uses `learn-mcp-step-14-shared`; the enterprise route uses the `ENTERPRISE_NEON_URL` connector secret. Both connector routes passed the row-level security checks. No company currently uses the enterprise route.

## Verification

- `npm run typecheck`: passed.
- `npm test`: 20 tests passed.
- Tenant isolation checks against both new databases: passed.
- Public `/mcp` without a token: 401 with an OAuth challenge.
- OAuth discovery endpoint: 200.
- Live authenticated Tasks flow: discovery, creation, `input_required`, `tasks/update`, final result and `tasks/cancel` passed.
- Live one-year `generate_sales_report` returned task `ca375358-a8b0-4f4d-a501-e50dc3eec22a` and reached `completed`. This smoke test used a newly created company with no orders, so all 12 monthly totals were zero.
- Live client without Tasks support: `generate_sales_report` returned a fallback report ID, then reached manager approval and publication after a test admin approved it.

Claude and ChatGPT client screenshots and manual passes remain to be recorded.

## Report demo data

The primary connected company has repeatable `S14-DEMO-*` orders for every month of 2025 and 2026. Run `ORG_ID=<your company ID> npm run seed:report-demo` from this step folder to add them to another company; existing order IDs and lines are left alone. After seeding the primary company, a tenant-scoped read showed 24 orders and 10225.00 in revenue for 2025, and 37 orders and 33025.00 for 2026 (including 13 pre-existing orders). The currency is whatever that company's settings specify.
