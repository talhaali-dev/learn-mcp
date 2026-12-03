Live MCP URL pending deployment.

# Step 20 billing

| Plan | Test monthly price | Units per UTC month |
| --- | ---: | ---: |
| Free | $0 | 100 |
| Pro | $19 | 2,000 |
| Team | $59 | 10,000 |

These are example prices for the bootcamp. Ordinary authenticated tool calls use one unit, reports use one per month of data, and imports use one per ten rows rounded up. Plan inspection, checkout and billing recovery remain available at the limit. Report and import previews quote their cost before reserving units. Admitted jobs carry their plan and entitlement revision. The next run-time check stops work after a downgrade or cancellation. Already reserved units stay charged for the month, including failed or cancelled admitted work.

Billing uses the shared Neon database for both tenancy tiers and the established tenant transaction helper. A company’s Durable Object serializes its reservations. Stripe Checkout and Billing Portal use tenant-owned records. A verified webhook resolves the company from the stored provider ID, reads the latest Stripe subscription, and commits the event receipt and plan change together.

Directory materials are in [DISTRIBUTION.md](DISTRIBUTION.md). The setup and hosted test-mode purchase procedure are in [RELEASE.md](RELEASE.md).

Development uses the isolated schema-only `step-20` branch from the released Step 19 Neon schema. The Workers tests, Wrangler dry runs, authenticated local MCP smoke, and live Neon billing checks with simulated Stripe passed. A real Stripe test payment and hosted Claude and ChatGPT evidence are pending.
