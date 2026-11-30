Live `/mcp` URL: https://learn-mcp-step-05.growwithtalhaofficial.workers.dev/mcp

# Step 05 implementation notes

## Build and deploy

1. Neon project `learn-mcp-step-05` (`lucky-violet-85289908`) has persistent branch `step-05` and rehearsal branch `step-05-dev`. The local `.neon` context points to dev. Four migrations applied successfully on both branches; rerunning on dev skipped all four unchanged migrations.
2. D1 database `learn-mcp-step-05-auth` has its own binding in `wrangler.jsonc`. The copied Better Auth migration applied remotely. Local D1 still uses its own state.
3. The ignored `.dev.vars` has a local Better Auth secret, local `PUBLIC_URL`, and the dev branch `NEON_URL`. Keep it out of git. The production Worker has a separate Better Auth secret and a pooled `step-05` Neon connection in Cloudflare secrets; `PUBLIC_URL` is a non-secret Wrangler variable.
4. `npm run migrate` records hashes in `schema_migrations`, skips unchanged files, and rejects edits to applied files. Use a direct Neon connection for migrations. For new work, rehearse on `step-05-dev` before applying to `step-05`.
5. `npm run seed` copies the demo rows into the `ORG_ID` supplied in the shell. It uses `ON CONFLICT DO NOTHING`, so rerunning is safe. A disposable smoke-test company was seeded and then removed after verification. After the first real sign-in, `Talha Ali's company` (`ICrsErRswooePfwo6dT8YrMQK5b5K5NR`) was seeded: 52 orders, 54 order lines, 12 months of revenue, totaling 1077.75 in the sample data.
6. The Worker was deployed with `npm run deploy`. Public checks returned 200 for the OAuth protected-resource metadata and sign-in page. A live OAuth authorization-code flow listed all four tools, described 23 schema columns, returned 12 monthly revenue rows, and found the conflicting-city anomaly. `npm run typecheck` and `npm test` pass (3 tests). Claude and ChatGPT client screenshots still require a signed-in browser session; browser control did not start in this environment.

The Worker uses Neon's HTTP driver for short, read-only requests. The Node-only migration and seed scripts use `pg` so each full SQL file and its migration record run in a transaction. D1 continues to hold Better Auth data only.

## Normalization walkthrough

The import starts in `staging.flat_sales`. It repeats customer name, email and city on every order, and repeats product name, category and price on every line. Rows 12 and 36 contain a second product in `extra_products`, which puts a list inside one cell.

1. **1NF:** A cell should contain one value, with no repeating group. Migration `0002` expands `extra_products` into separate rows in `staging.nf1_sales`. The key `(org_id, order_id, line_no)` identifies one product sold on one order. Every line has one `product_id`, quantity and unit price.
2. **2NF:** Facts in a table with a composite key must depend on the whole key. In `nf1_sales`, `ordered_at`, `customer_id`, `customer_name`, `customer_email` and `customer_city` depend on `order_id`, not `line_no`. Migration `0003` moves them to `staging.nf2_orders` and leaves line facts in `staging.nf2_order_lines`.
3. **3NF:** Non-key facts should not depend on another non-key fact. Customer name, email and city depend on `customer_id`; product name and category depend on `product_id`; category name depends on its category key. Migration `0004` gives those facts homes in `customers`, `products` and `categories`, linked to `orders` and `order_items`. Every business table has `org_id`, and every foreign key includes it, preventing a cross-company reference.

`order_items.unit_price` is a deliberate historical snapshot. A later catalog price change must not change the price charged on an earlier order. All other repeated descriptive facts are removed. The source's `CUS-1` has both Karachi and Karachi North; the normalized migration chooses its first observed city as canonical. A real import would require review of that conflict before accepting it.

```mermaid
erDiagram
  customers ||--o{ orders : places
  orders ||--|{ order_items : contains
  products ||--o{ order_items : sold_as
  categories ||--o{ products : classifies
  customers { text org_id PK
              text customer_id PK
              text name
              text email UK
              text city }
  categories { text org_id PK
               text category_id PK
               text name UK }
  products { text org_id PK
             text product_id PK
             text category_id FK
             text name
             numeric catalog_price }
  orders { text org_id PK
           text order_id PK
           text customer_id FK
           date ordered_at }
  order_items { text org_id PK
                text order_id PK
                int line_no PK
                text product_id FK
                int quantity
                numeric unit_price }
```

## Check the flat-table anomalies on the dev branch

Run these in a transaction and roll it back so the source remains intact:

```sql
BEGIN;
-- Update anomaly: one customer's city changes on only one repeated row.
UPDATE staging.flat_sales SET customer_city = 'Hyderabad'
WHERE org_id = 'demo-stockroom' AND raw_id = 1;
SELECT raw_id, customer_city FROM staging.flat_sales
WHERE org_id = 'demo-stockroom' AND customer_id = 'CUS-1' ORDER BY raw_id;

-- Insert anomaly: an unsold product has no order row in which to exist.
-- A row with only product data cannot satisfy the required order/customer fields.
INSERT INTO staging.flat_sales (org_id, raw_id, product_id, product_name, category_name, unit_price, quantity)
VALUES ('demo-stockroom', 1000, 'PROD-999', 'New Product', 'Packing', 3.00, 1);
-- The INSERT fails; continue in a new transaction after ROLLBACK.
ROLLBACK;

BEGIN;
-- Delete anomaly: deleting a customer's sales erases the customer's details.
DELETE FROM staging.flat_sales WHERE org_id = 'demo-stockroom' AND customer_id = 'CUS-1';
SELECT count(*) FROM staging.flat_sales WHERE org_id = 'demo-stockroom' AND customer_id = 'CUS-1';
ROLLBACK;
```

The update, insert and delete examples should be run as separate transactions in a SQL client, since a failed INSERT aborts its current transaction. The `compare_designs` tool shows the bundled-product and inconsistent-city effects without changing data.

## Client checks

Use MCP Inspector against local `/mcp`, then connect the deployed endpoint in Claude and ChatGPT. Ask: “Explain the sales schema and its keys”; “What was monthly revenue?”; “Which products sold most?”; “Who were the best customers?”; and “Why did the old spreadsheet give one customer two cities?” The first answer should use `describe_schema`, the next three `answer_business_question`, and the last `compare_designs`. Save the required screenshots after testing the live endpoint.

The ChatGPT check used the deployed `answer_business_question` tool with `monthly_revenue` and reported 1,077.75 across 12 months of sample sales. The screenshot is saved as `chatgpt.png` in this step folder.

![ChatGPT monthly revenue check](chatgpt.png)
