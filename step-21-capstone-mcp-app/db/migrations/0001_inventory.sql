BEGIN;

CREATE TABLE products (
  org_id text NOT NULL,
  sku text NOT NULL CHECK (char_length(sku) BETWEEN 1 AND 48),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  reorder_point integer NOT NULL CHECK (reorder_point >= 0),
  PRIMARY KEY (org_id, sku)
);

CREATE TABLE stock_movements (
  org_id text NOT NULL,
  movement_id uuid NOT NULL,
  sku text NOT NULL,
  quantity_delta integer NOT NULL CHECK (quantity_delta <> 0),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, movement_id),
  FOREIGN KEY (org_id, sku) REFERENCES products (org_id, sku)
);

CREATE INDEX stock_movements_by_product ON stock_movements (org_id, sku);

ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE products FORCE ROW LEVEL SECURITY;
CREATE POLICY products_company ON products
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_movements FORCE ROW LEVEL SECURITY;
CREATE POLICY stock_movements_company ON stock_movements
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

COMMIT;
