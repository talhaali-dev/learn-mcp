# Step 19 client acceptance

Connect each client to the Step 19 staging MCP server using the fixture company. Use a fresh chat for each prompt. Print the prompts with `npm run evals:dashboard -- --worksheet` and replace the import and report placeholders with IDs from the signed-in user’s own fixtures.

Record a pass when the expected tool succeeds with the expected dates or ID and the widget renders. Inspect the import refresh, order pagination, report status updates and the form’s confirmation. Test a second company with different sales and verify that its totals differ and that it cannot read the first company’s job IDs.

| Case | Expected tool | Expected widget | claude.ai | Claude Desktop | ChatGPT | Observations |
| --- | --- | --- | --- | --- | --- | --- |
| dashboard-01 | `get_sales_kpis` | `ui://stockroom/sales-kpis` | Pending | Pending | Pending | |
| dashboard-02 | `get_sales_kpis` | `ui://stockroom/sales-kpis` | Pending | Pending | Pending | |
| dashboard-03 | `get_sales_summary` | `ui://stockroom/sales` | Pending | Pending | Pending | |
| dashboard-04 | `get_sales_summary` | `ui://stockroom/sales` | Pending | Pending | Pending | |
| dashboard-05 | `get_sales_summary` | `ui://stockroom/sales` | Pending | Pending | Pending | |
| dashboard-06 | `get_sales_summary` | `ui://stockroom/sales` | Pending | Pending | Pending | |
| dashboard-07 | `get_sales_summary` | `ui://stockroom/sales` | Pending | Pending | Pending | |
| dashboard-08 | `get_sales_summary` | `ui://stockroom/sales` | Pending | Pending | Pending | |
| dashboard-09 | `get_sales_forecast` | `ui://stockroom/sales-forecast` | Pending | Pending | Pending | |
| dashboard-10 | `get_sales_forecast` | `ui://stockroom/sales-forecast` | Pending | Pending | Pending | |
| dashboard-11 | `list_orders` | `ui://stockroom/orders` | Pending | Pending | Pending | |
| dashboard-12 | `list_orders` | `ui://stockroom/orders` | Pending | Pending | Pending | |
| dashboard-13 | `view_draft` | `ui://stockroom/draft-order` | Pending | Pending | Pending | |
| dashboard-14 | `view_draft` | `ui://stockroom/draft-order` | Pending | Pending | Pending | |
| dashboard-15 | `show_order_form` | `ui://stockroom/order-form` | Pending | Pending | Pending | |
| dashboard-16 | `show_order_form` | `ui://stockroom/order-form` | Pending | Pending | Pending | |
| dashboard-17 | `get_import_status` | `ui://stockroom/import-status` | Pending | Pending | Pending | |
| dashboard-18 | `get_import_status` | `ui://stockroom/import-status` | Pending | Pending | Pending | |
| dashboard-19 | `show_report_task` | `ui://stockroom/task-status` | Pending | Pending | Pending | |
| dashboard-20 | `show_report_task` | `ui://stockroom/task-status` | Pending | Pending | Pending | |
