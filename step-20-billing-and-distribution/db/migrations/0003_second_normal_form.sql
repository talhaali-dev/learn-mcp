-- Order facts leave the composite-key line table. Customer and product facts
-- still depend transitively on their IDs; the next migration removes them.
CREATE TABLE staging.nf2_orders (
  org_id text NOT NULL, order_id text NOT NULL, ordered_at date NOT NULL,
  customer_id text NOT NULL, customer_name text NOT NULL,
  customer_email text NOT NULL, customer_city text NOT NULL,
  PRIMARY KEY (org_id, order_id)
);
CREATE TABLE staging.nf2_order_lines (
  org_id text NOT NULL, order_id text NOT NULL, line_no integer NOT NULL,
  product_id text NOT NULL, product_name text NOT NULL,
  category_name text NOT NULL, unit_price numeric(12,2) NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (org_id, order_id, line_no),
  FOREIGN KEY (org_id, order_id) REFERENCES staging.nf2_orders (org_id, order_id)
);

INSERT INTO staging.nf2_orders
SELECT DISTINCT ON (org_id, order_id) org_id, order_id, ordered_at,
       customer_id, customer_name, customer_email, customer_city
FROM staging.nf1_sales ORDER BY org_id, order_id, line_no;

INSERT INTO staging.nf2_order_lines
SELECT org_id, order_id, line_no, product_id, product_name,
       category_name, unit_price, quantity FROM staging.nf1_sales;
