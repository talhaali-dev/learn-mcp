# Stockroom Inventory in ChatGPT

Use the isolated **Northline Demo Warehouse** company for walkthroughs. Its catalog, supplier, accounts, and orders are synthetic. The separate Harbor Demo Warehouse lets you demonstrate that the same SKU and purchase-order IDs stay isolated. Open the private demo sign-in file supplied separately and enter the credentials on Stockroom's sign-in page. Keep the credentials out of chat messages, screenshots, and recordings.

Open a new conversation, type `@`, and choose **Stockroom Inventory**. If the installed connection uses another company, reconnect with the demo sign-in and select Northline during authorization. The connector's URL ends in `/mcp`. [Connect and test a ChatGPT plugin](https://developers.openai.com/plugins/deploy/connect-chatgpt)

Before recording, try the **Resume** case below with the Northline manager and wait for **Complete**. The demo starts with one interrupted import for NORTH, and the app allows one active import per supplier. Resuming it leaves the starting catalog prices in place.

## Three-minute demo

| Time | What to say or do | What to show |
| --- | --- | --- |
| 0:00–0:30 | “What’s running low? Show the first two items.” Click **Next** if available. | Stock table. `BX-100` starts at 8 on hand, and `LB-200` starts at 0. |
| 0:30–1:20 | “Open the reorder form for NORTH.” Choose `BX-100`, enter quantity **3**, and save the draft. Submit it for approval, confirm approval, then record full delivery. | Reorder form and order card. The initial draft costs **$4.47**. Approval and receiving each require a confirmation. Use **Refresh** until the approved status appears. |
| 1:20–1:40 | “What’s my on-hand count for BX-100 now? Then show the inventory dashboard.” | The count rises to **11** after one receipt. The dashboard shows low stock, out-of-stock products, and open order value. |
| 1:40–2:30 | Paste the price import prompt below. Check the CSV in the preview, then select **Confirm import**. Refresh the import status if it is still processing. | The import widget shows **1 applied** and **3 rejected**. Show the row errors before returning to the catalog. |
| 2:30–3:00 | “Show our company plan and remaining monthly usage.” Then open **Manage plan**. | Company plan and metered usage, followed by the browser plans page. Continue to Stripe to show the test checkout handoff. |

If ChatGPT requests written confirmation, supply the specific phrase it shows. For approval, receipt, and the CSV import, the server expects `APPROVE`, `RECEIVE`, and `IMPORT` respectively. Wait for each result before asking ChatGPT to take the next step.

The values in the walkthrough describe the fresh fixtures. On a repeat run, note the starting stock count and check for an increase of exactly three. The carton price stays at $1.73 after the first successful import.

### Price import prompt

Paste this in a single message so ChatGPT sends the exact rows to the tool:

```text
Import these supplier prices for NORTH. Use the CSV exactly as pasted, including the bad rows. Show me the import status when it starts.

sku,price_minor
BX-100,173
MISSING,120
TP-300,invalid
BX-100,500
```

The first row updates the carton unit price to **$1.73** in the catalog. Rejected rows should be numbered **3, 4, and 5**. An already-saved order keeps its original price.

## Full QA pass

Use the [25-prompt evaluation](prompts.md) for the full host test. In addition to the short demo, verify these seeded cases:

| Check | Prompt or action | Passing result |
| --- | --- | --- |
| Staff restrictions | Sign in as Northline staff. Save and submit a new draft. Ask to approve it using the same staff connection. | The manager-only call is refused. Switch to the manager connection and approve the same order ID. |
| Idempotent receipt | After receiving the new order once, request another receipt for the same ID. Then get the stock count. | The order remains received and the SKU count stays the same. |
| Overdue delivery | Ask “Show purchase order 66f1ad8f-b6ef-43cd-b255-acfc88149cb0. Does the supplier need a follow-up?” | The order card displays the overdue notice. This order is seeded in an overdue state to demonstrate the UI without waiting seven days. |
| Resume | As the Northline manager, ask “Show supplier import 58a1a810-ad35-41e3-b343-1e3e19f335cf,” then select **Resume import** or ask to resume it. | The remaining row is queued and applied. The interrupted state is a seeded fixture. |
| Tenant boundary | From Northline, ask “Show purchase order e79ba1d3-d9a9-4977-a5a7-27443bb02d21.” Optionally open the plan or stock table with the Harbor sign-in. | Northline gets **Purchase order not found**. Harbor's own `BX-100` count is 17. |
| Input and confirmation | Try quantity 0, decline an approval, and submit the example import. | Validation rejects the quantity, a declined approval leaves the order pending, and invalid CSV rows are visible without preventing the valid row. |
| Billing permissions | Open the plans page using the staff login, then repeat with the Northline manager. | Staff sees the plan but cannot start a purchase. The manager can open Stripe Checkout in test mode. |

To test activation, confirm Checkout says **Test mode**. In Stripe, enter `4242 4242 4242 4242`, a future expiry date, and any three-digit CVC. Then refresh the company plan in ChatGPT after the webhook runs and check for the new allowance. Do this separately from the video walkthrough if you want it to start on the Free plan. [Stripe test cards](https://docs.stripe.com/testing#cards)

If you only get a text result, log whether the expected tool ran and whether the widget rendered separately. If the plugin displays a Sales dashboard or lists sales tools, verify the installed connection URL is `https://learn-mcp-step-21.growwithtalhaofficial.workers.dev/mcp`. Refresh the plugin metadata and start a new ChatGPT conversation if the tool list is stale. Save at least three distinct intent-selected screens for the ChatGPT submission evidence.
