CREATE SCHEMA staging;

-- This deliberately denormalized source repeats customer and product facts.
CREATE TABLE staging.flat_sales (
  org_id text NOT NULL,
  raw_id integer NOT NULL,
  order_id text NOT NULL,
  ordered_at date NOT NULL,
  customer_id text NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  product_id text NOT NULL,
  product_name text NOT NULL,
  category_name text NOT NULL,
  unit_price numeric(12,2) NOT NULL,
  quantity integer NOT NULL,
  extra_products jsonb NOT NULL DEFAULT '[]',
  PRIMARY KEY (org_id, raw_id)
);

-- Twelve months of distributor sales. Two rows have several products in one cell.
INSERT INTO staging.flat_sales (
  org_id, raw_id, order_id, ordered_at, customer_id, customer_name,
  customer_email, customer_city, product_id, product_name, category_name,
  unit_price, quantity, extra_products
)
SELECT 'demo-stockroom', n, 'ORD-' || lpad(n::text, 3, '0'),
       date '2025-01-01' + ((n - 1) * 7),
       'CUS-' || ((n - 1) % 4 + 1),
       (ARRAY['Aster Retail', 'Beacon Supply', 'Cedar Market', 'Delta Foods'])[((n - 1) % 4) + 1],
       (ARRAY['orders@aster.example', 'buy@beacon.example', 'team@cedar.example', 'ops@delta.example'])[((n - 1) % 4) + 1],
       CASE WHEN n = 9 THEN 'Karachi North'
            ELSE (ARRAY['Karachi', 'Lahore', 'Islamabad', 'Multan'])[((n - 1) % 4) + 1] END,
       'PROD-' || ((n - 1) % 4 + 1),
       (ARRAY['Packing Tape', 'Shipping Labels', 'Cardboard Carton', 'Thermal Paper'])[((n - 1) % 4) + 1],
       (ARRAY['Packing', 'Packing', 'Boxes', 'Paper'])[((n - 1) % 4) + 1],
       (ARRAY[4.50, 8.00, 2.25, 12.00]) [((n - 1) % 4) + 1],
       (n % 5) + 1,
       CASE WHEN n IN (12, 36)
         THEN '[{"product_id":"PROD-005","product_name":"Bubble Wrap","category_name":"Packing","unit_price":6.75,"quantity":2}]'::jsonb
         ELSE '[]'::jsonb END
FROM generate_series(1, 52) AS n;
