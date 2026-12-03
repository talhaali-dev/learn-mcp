# Stockroom Sales distribution

**Listing summary.** Review company sales, explore order details, and track imports and sales reports from your conversation. The plan and usage widget shows your company’s monthly allowance. Company owners and admins can manage the test subscription through Stripe.

## Submission checklist

| Material | Status |
| --- | --- |
| Public HTTPS MCP endpoint and OAuth sign-in | Deploy Step 20 on its own Worker and validate both hosts. |
| Tool titles, annotations, tenant scoping | Included in the server. Verify the displayed tool catalog in both clients. |
| Listing name, description and use cases | Drafted here. Confirm the publisher name, website and support contact. |
| Icon, documentation and final policy URLs | Prepare the icon and publish the help, privacy and terms pages under your own domain. |
| Reviewer access | Use the disposable accounts below. Share credentials through the portal’s secure form. |
| Claude carousel | Capture three to five PNGs at least 1,000 pixels wide. Crop to the widget response and include each prompt separately. |
| ChatGPT review | Prepare the plugin ZIP with the HTTPS MCP connection and listing metadata, the demo recording, and the review cases below. Declare the external Stripe flow when the dashboard asks about commerce. |
| Release evidence | Capture both clients’ usage-limit and post-upgrade states after completing a real test-mode purchase. |

[Claude connector submission](https://claude.com/docs/connectors/building/submission) · [Claude review criteria](https://claude.com/docs/connectors/building/review-criteria) · [ChatGPT plugin submission](https://developers.openai.com/plugins/deploy/submission)

Stripe checkout and the billing portal open in the browser. The hosts may ask users to confirm opening Stripe’s domain. In Claude, allowlist only link origins you own. [Claude connector submission](https://claude.com/docs/connectors/building/submission#allowed-link-uris)

## Reviewer account plan

Create a seeded **Review Company A** with a company owner and a member. Use synthetic customers, products, and orders. Start with the free plan and leave enough units for the first four checks. Provide a separate **Review Company B** with its own OAuth sign-in and different seed data for the isolation check. Prepare a limited test company or run the quota scenario after the other checks so reviewers can complete both. Revoke access and clear the reviewer data when the review ends. Keep all credentials, tokens, and session URLs out of screenshots and package metadata.

| Positive scenario | Prompt | Expected behavior |
| --- | --- | --- |
| Company plan | “Show my company plan and remaining usage.” | The plan widget shows the signed-in company’s current plan, usage, and UTC month. |
| Revenue | “Show monthly revenue for the last three months.” | The chart shows only the signed-in company’s monthly totals. |
| Order records | “Show the first five orders from last month.” | The orders table shows the requested date range and page. |
| Cost confirmation | “Start a sales report for 2026.” | The server quotes 12 usage units and asks for confirmation before starting work. |
| Upgrade | “I want to upgrade this company to Pro.” | With the owner account, the connector offers a Stripe test checkout. After completing it, a refresh shows Pro when the webhook is processed. |

| Negative scenario | Prompt | Expected behavior |
| --- | --- | --- |
| Unauthorized billing | Ask to upgrade while signed in as a regular member. | Billing refuses the request. |
| Cross-company data | While signed in to Company B, ask to open a report ID created by Company A. | The server returns a scoped not-found error. |
| Allowance exhausted | On the test company with no units remaining, ask to show an orders table. | The server explains the limit, and the company plan remains available. |

Use the plan widget before and after the checkout, the quota message, and a sales chart as capture candidates. For the demo recording, show OAuth sign-in, a scoped sales read, the plan widget, the limit message, and the change after the Stripe webhook reaches the Worker. Use synthetic data and crop any payment or identity details.

## Privacy policy draft

Stockroom Sales is operated by **[operator legal name]**. Contact **[privacy email]** to ask about your data or request access or deletion. The service processes account identifiers, company membership, user-provided order and catalog data, job records, usage counters, and billing references to provide the dashboard, protect company access, and manage subscriptions. Cloudflare runs the service, Neon stores business and billing records, and Stripe processes payment data on its hosted pages. Tool results are shared with the chat host chosen by the user. The server stores Stripe references and subscription state. Card details are collected on Stripe’s pages.

Publish the actual retention periods for application data, logs, backups, and billing records, and explain how customers can export or delete their data. Add the operator’s support and privacy contact information before publication.

## Terms draft

Use Stockroom Sales only for companies and data you are authorized to manage. The free, pro, and team plans have monthly usage limits. The plan owner can manage subscriptions through the billing portal. The bootcamp deployment uses Stripe test mode. Document the live pricing, billing interval, cancellation, support, and refund terms before offering real subscriptions. Identify the service operator and provide contact details before publishing.
