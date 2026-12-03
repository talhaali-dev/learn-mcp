Public MCP URL pending deployment.

# Stockroom sales dashboard

The host selects a tool from the user’s request. A tool returns scoped data and links to its MCP App resource. Each resource bundles its own React view, and shared components provide the cards, tables, charts, forms, and job reports.

| User intent | Tool and widget | Skill |
| --- | --- | --- |
| How did we do last quarter? | `get_sales_kpis` opens period totals. | Monthly sales review for a broader review |
| Show monthly revenue this year. | `get_sales_summary` with `month` opens the trend chart. | Monthly sales review for comparisons |
| Which products brought in the most revenue last month? | `get_sales_summary` with `product` opens the ranking chart. | Monthly sales review when requested |
| Who were our top customers last month? | `get_sales_summary` with `customer` opens the ranking chart. | Monthly sales review when requested |
| What was the sales forecast last quarter? | `get_sales_forecast` opens the estimate and actuals chart. | Monthly sales review when requested |
| Show me the orders behind this month’s numbers. | `list_orders` opens the paginated table. | Monthly sales review for supporting detail |
| Open my saved order draft. | `view_draft` opens the current user’s draft. | — |
| Let me enter an order. | `show_order_form` opens an entry form with confirmation. | — |
| What happened to the orders I imported? | `get_import_status` opens the queued import’s counts and rejected rows. | — |
| Is my annual report ready? | `show_report_task` opens the Workflow report with live status. | — |

The forecast uses the average of the three recorded months before the requested calendar quarter. It requires data for all three months and displays actuals for closed months. Historical estimates are reconstructed from today’s order records.

Generative UI fits exploratory sales questions. A monthly review can start with totals and add a product ranking or order detail as the conversation develops. A fixed form fits order entry, where field order, visible inputs, and confirmation should stay predictable. These observations are from the implementation. Record hosted client behavior in the [client acceptance table](evals/client-results.md).

Tenant isolation uses the established token-derived tenant, current membership, and Postgres row-level security. Drafts and job lookups also use the signed-in user’s identity. Widget HTML is shared and gets its data from authenticated tool results.

The local Worker passed the authenticated widget smoke check. Live Neon checks verified the dashboard calculations, missing-history forecasts, and company isolation on the `step-19` branch. The 20 prompt fixtures passed validation. The hosted Claude and ChatGPT runs are pending.
