CREATE TABLE customers (
  org_id text NOT NULL, customer_id text NOT NULL,
  name text NOT NULL, email text NOT NULL, city text NOT NULL,
  PRIMARY KEY (org_id, customer_id), UNIQUE (org_id, email)
);
CREATE TABLE categories (
  org_id text NOT NULL, category_id text NOT NULL, name text NOT NULL,
  PRIMARY KEY (org_id, category_id), UNIQUE (org_id, name)
);
CREATE TABLE products (
  org_id text NOT NULL, product_id text NOT NULL, category_id text NOT NULL,
  name text NOT NULL, catalog_price numeric(12,2) NOT NULL CHECK (catalog_price >= 0),
  PRIMARY KEY (org_id, product_id),
  FOREIGN KEY (org_id, category_id) REFERENCES categories (org_id, category_id)
);
CREATE TABLE orders (
  org_id text NOT NULL, order_id text NOT NULL, customer_id text NOT NULL,
  ordered_at date NOT NULL,
  PRIMARY KEY (org_id, order_id),
  FOREIGN KEY (org_id, customer_id) REFERENCES customers (org_id, customer_id)
);
CREATE TABLE order_items (
  org_id text NOT NULL, order_id text NOT NULL, line_no integer NOT NULL,
  product_id text NOT NULL, quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  PRIMARY KEY (org_id, order_id, line_no),
  FOREIGN KEY (org_id, order_id) REFERENCES orders (org_id, order_id),
  FOREIGN KEY (org_id, product_id) REFERENCES products (org_id, product_id)
);
CREATE INDEX orders_by_date ON orders (org_id, ordered_at);
CREATE INDEX orders_by_customer ON orders (org_id, customer_id);
CREATE INDEX items_by_product ON order_items (org_id, product_id);

-- Pick the first observed customer record as the canonical fact. The
-- conflicting city in the flat import is retained for compare_designs.
INSERT INTO customers
SELECT DISTINCT ON (org_id, customer_id) org_id, customer_id,
       customer_name, customer_email, customer_city
FROM staging.nf2_orders ORDER BY org_id, customer_id, order_id;

INSERT INTO categories
SELECT DISTINCT org_id, lower(replace(category_name, ' ', '-')), category_name
FROM staging.nf2_order_lines;

INSERT INTO products
SELECT DISTINCT ON (org_id, product_id) org_id, product_id,
       lower(replace(category_name, ' ', '-')), product_name, unit_price
FROM staging.nf2_order_lines ORDER BY org_id, product_id, order_id, line_no;

INSERT INTO orders
SELECT org_id, order_id, customer_id, ordered_at FROM staging.nf2_orders;

-- This deliberate copy records the price at sale time, even if a catalog
-- price changes later.
INSERT INTO order_items
SELECT org_id, order_id, line_no, product_id, quantity, unit_price
FROM staging.nf2_order_lines;
