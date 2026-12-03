# Step 18 cross-client acceptance checklist

Run this checklist on staging before production approval. Use two disposable companies and accounts with admin and staff roles. Seed recognizable orders, products and policy passages in each company. Use disposable data for write actions, including when verifying them against production. Record the commit, Worker version, date, client version and outcome in your step notes. In each target app, add the configured HTTPS `/mcp` endpoint as a remote connector, sign in, choose a company, grant the scopes needed for the scenario, and start a fresh chat.

Check each client box after completing the actions and observing the expected result. If a host lacks an extension, record the host and verify the listed fallback there. Use protocol smoke tests for native extension coverage.

| Scenario and expected result | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- |
| Connect and reconnect using OAuth. Verify the intended company in `list_my_companies` and repeat after switching to a separate connection for the other company. | [ ] | [ ] | [ ] |
| Run `describe_schema`, `answer_business_question` and `compare_designs`. Compare named reports with the fixture, including known monthly order counts. | [ ] | [ ] | [ ] |
| Open `list_orders` in the **orders table** and get the next page with a filter still applied. Open `get_sales_summary` in the **sales chart** and compare totals with fixture orders. | [ ] | [ ] | [ ] |
| Request `show_order_form`, open the **order form**, submit a disposable order and verify its status. Call `create_order` separately, cancel one confirmation, then confirm a different request and verify exactly one new order. | [ ] | [ ] | [ ] |
| Test `add_to_draft`, `view_draft`, `clear_draft`, and `submit_draft` using the **draft order** widget. Reopen the chat to verify draft persistence and check that a second user has their own draft. | [ ] | [ ] | [ ] |
| Call `bulk_import_orders` with two fixture rows, including one that fails validation in processing. Check `get_import_status` and verify correct counts and a recoverable row error. Cancel a separate import before confirmation. | [ ] | [ ] | [ ] |
| Run `start_sales_report` and `get_report_status` through approval and `approve_report`. Verify a published report after confirmation. | [ ] | [ ] | [ ] |
| Run `generate_sales_report` and `show_report_task`. Verify the **task status** widget updates. Check native Tasks status and cancellation where supported and the report status fallback elsewhere. | [ ] | [ ] | [ ] |
| Run `get_company_settings` and `update_company_settings`. Confirm the new display currency, fiscal year start and threshold using the same company connection. | [ ] | [ ] | [ ] |
| Run `get_company_playbook` and `update_company_playbook`. Confirm the company skill reflects the change and another company receives only its own playbook. Verify discovery and read access for the shared skill. | [ ] | [ ] | [ ] |
| Run `list_company_members`, `invite_member` and `remove_member` using disposable accounts. Verify staff cannot administer members and a removed member loses access on the next request. | [ ] | [ ] | [ ] |
| Run `add_policy_document` and `search_sales_policy`. Verify a cited passage for a known policy and abstention on an unrelated question. | [ ] | [ ] | [ ] |
| Run `index_product_descriptions` and `find_products`. Verify the expected SKU is present in results and a recognizable SKU from the other company is absent. | [ ] | [ ] | [ ] |
| Set `set_event_subscriptions`, create an order and check `list_recent_events`. Verify native event polling if supported and subscribed inbox results through the tool fallback. | [ ] | [ ] | [ ] |
| Open widgets with light and dark host themes. Verify controls, loading and error states, and a readable text fallback when the host omits widget rendering. | [ ] | [ ] | [ ] |
| Using the second company, attempt to read the first company's report and import IDs and confirm access is denied. Check its sales, settings, events and private skill for first-company fixture data. | [ ] | [ ] | [ ] |
| Use a staff connection to attempt an admin action. Demote or remove a disposable operator while background work is waiting, then verify a consequential action stops and appears in the audit trail. | [ ] | [ ] | [ ] |

For evidence, record failures and fallback paths alongside the test outcome. Capture `claude.png` and `chatgpt.png` once the production server passes. Crop out private details. Put the verified production MCP endpoint and project defence link in `NOTES.md` and follow the Step 18 submission checklist.
