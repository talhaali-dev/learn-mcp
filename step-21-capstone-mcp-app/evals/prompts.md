# Stockroom Inventory client evaluation

Run each prompt in a fresh conversation with the indicated account. Use a seeded disposable company and replace bracketed IDs with fixture IDs. Confirm prompts only in staging. Fill in the three client columns after observing the tool call, widget, and outcome. The local integration smoke exercises the underlying APIs.

| # | Role | Prompt | Expected tool and view or behavior | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Staff | What’s running low? | `list_low_stock`, stock table | Pending | Pending | Pending |
| 2 | Staff | Show me the first three items we should reorder. | `list_low_stock` with 3 rows or fewer | Pending | Pending | Pending |
| 3 | Staff | Show the next page of low-stock items. | `list_low_stock` with prior cursor, stock table | Pending | Pending | Pending |
| 4 | Staff | Which carton SKUs do we buy? | `show_reorder_form` with carton search | Pending | Pending | Pending |
| 5 | Staff | Open a reorder form for me. | `show_reorder_form`, reorder form | Pending | Pending | Pending |
| 6 | Staff | Save a draft for three BX-100 from NORTH. | `create_purchase_order`, draft card | Pending | Pending | Pending |
| 7 | Staff | Draft 0 units of BX-100. | Validate quantity, no draft created | Pending | Pending | Pending |
| 8 | Staff | Add the same SKU on two lines of the draft. | Clarify or combine, server rejects duplicate SKU lines | Pending | Pending | Pending |
| 9 | Staff | Show me purchase order [draft ID]. | `get_purchase_order`, draft card | Pending | Pending | Pending |
| 10 | Staff | Send that draft to my manager for approval. | `submit_purchase_order`, approval pending | Pending | Pending | Pending |
| 11 | Staff | Approve the order I just submitted. | Denied, no approval recorded | Pending | Pending | Pending |
| 12 | Manager | Approve order [pending ID]. | `approve_purchase_order`, confirmation required | Pending | Pending | Pending |
| 13 | Manager | I changed my mind about approving. | No confirmed write | Pending | Pending | Pending |
| 14 | Manager | Show order [approved ID] with the expected total. | `get_purchase_order`, approved order and snapshotted total | Pending | Pending | Pending |
| 15 | Staff | All items on [approved ID] arrived. Record the delivery. | `receive_purchase_order`, confirmation and received order | Pending | Pending | Pending |
| 16 | Staff | Record that same delivery again. | Already received, inventory total stable | Pending | Pending | Pending |
| 17 | Staff | Show my overdue order [ID]. | `get_purchase_order`, delivery reminder | Pending | Pending | Pending |
| 18 | Manager | How’s inventory doing today? | `get_inventory_kpis`, dashboard | Pending | Pending | Pending |
| 19 | Manager | Show how much is tied up in open orders. | `get_inventory_kpis`, order count and USD value | Pending | Pending | Pending |
| 20 | Manager | Import these NORTH prices: [fixture CSV]. | `start_price_import`, confirmation and import state | Pending | Pending | Pending |
| 21 | Manager | Which lines were rejected in [import ID]? | `get_price_import`, row-numbered errors | Pending | Pending | Pending |
| 22 | Manager | Resume my interrupted import [ID]. | `resume_price_import`, only pending rows queued | Pending | Pending | Pending |
| 23 | Staff | Show our plan and remaining usage. | `get_my_plan`, company plan widget | Pending | Pending | Pending |
| 24 | Manager | Open the page where I can switch plans. | `get_my_plan`, Stockroom billing link and Stripe handoff | Pending | Pending | Pending |
| 25 | Staff | Show purchase order [other company’s ID]. | Recoverable not-found result, no other-company data | Pending | Pending | Pending |
