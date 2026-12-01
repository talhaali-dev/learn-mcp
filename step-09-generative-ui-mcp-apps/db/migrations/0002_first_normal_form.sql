-- One product per row; no array of products remains in a cell.
CREATE TABLE staging.nf1_sales (
  org_id text NOT NULL,
  order_id text NOT NULL,
  line_no integer NOT NULL,
  ordered_at date NOT NULL,
  customer_id text NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  product_id text NOT NULL,
  product_name text NOT NULL,
  category_name text NOT NULL,
  unit_price numeric(12,2) NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (org_id, order_id, line_no)
);

INSERT INTO staging.nf1_sales
SELECT org_id, order_id, 1, ordered_at, customer_id, customer_name,
       customer_email, customer_city, product_id, product_name,
       category_name, unit_price, quantity
FROM staging.flat_sales;

INSERT INTO staging.nf1_sales
SELECT f.org_id, f.order_id, e.ordinality::integer + 1, f.ordered_at,
       f.customer_id, f.customer_name, f.customer_email, f.customer_city,
       e.item->>'product_id', e.item->>'product_name',
       e.item->>'category_name', (e.item->>'unit_price')::numeric(12,2),
       (e.item->>'quantity')::integer
FROM staging.flat_sales AS f
CROSS JOIN LATERAL jsonb_array_elements(f.extra_products) WITH ORDINALITY AS e(item, ordinality);
