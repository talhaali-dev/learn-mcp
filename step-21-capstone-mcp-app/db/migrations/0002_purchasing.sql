BEGIN;

CREATE TABLE suppliers (
  org_id text NOT NULL, supplier_code text NOT NULL, name text NOT NULL,
  PRIMARY KEY (org_id, supplier_code)
);
CREATE TABLE supplier_catalog (
  org_id text NOT NULL, supplier_code text NOT NULL, sku text NOT NULL,
  price_minor integer NOT NULL CHECK (price_minor BETWEEN 0 AND 100000000),
  PRIMARY KEY (org_id, supplier_code, sku),
  FOREIGN KEY (org_id, supplier_code) REFERENCES suppliers (org_id, supplier_code),
  FOREIGN KEY (org_id, sku) REFERENCES products (org_id, sku)
);
CREATE TABLE purchase_orders (
  org_id text NOT NULL, order_id uuid NOT NULL, supplier_code text NOT NULL, buyer_id text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approval_pending','approved','received','expired','stopped')),
  approver_id text, workflow_id uuid, approval_due_at timestamptz, delivery_due_at timestamptz,
  reminder_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, order_id),
  UNIQUE (org_id, workflow_id),
  FOREIGN KEY (org_id, supplier_code) REFERENCES suppliers (org_id, supplier_code)
);
CREATE TABLE purchase_order_lines (
  org_id text NOT NULL, order_id uuid NOT NULL, sku text NOT NULL,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 10000), price_minor integer NOT NULL CHECK (price_minor >= 0),
  PRIMARY KEY (org_id, order_id, sku),
  FOREIGN KEY (org_id, order_id) REFERENCES purchase_orders (org_id, order_id),
  FOREIGN KEY (org_id, sku) REFERENCES products (org_id, sku)
);
ALTER TABLE stock_movements ADD COLUMN purchase_order_id uuid;
ALTER TABLE stock_movements ADD FOREIGN KEY (org_id, purchase_order_id, sku)
  REFERENCES purchase_order_lines (org_id, order_id, sku);
CREATE UNIQUE INDEX one_receipt_per_order_line ON stock_movements (org_id,purchase_order_id,sku)
  WHERE purchase_order_id IS NOT NULL;
CREATE TABLE price_imports (
  org_id text NOT NULL, import_id uuid NOT NULL, supplier_code text NOT NULL, user_id text NOT NULL,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','complete','enqueue_failed','stopped')),
  PRIMARY KEY (org_id, import_id),
  FOREIGN KEY (org_id, supplier_code) REFERENCES suppliers (org_id, supplier_code)
);
CREATE TABLE price_import_rows (
  org_id text NOT NULL, import_id uuid NOT NULL, row_no integer NOT NULL, fields jsonb NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','applied','failed')), error text,
  PRIMARY KEY (org_id, import_id, row_no),
  FOREIGN KEY (org_id, import_id) REFERENCES price_imports (org_id, import_id)
);
CREATE UNIQUE INDEX one_active_import_per_supplier ON price_imports (org_id,supplier_code)
  WHERE state IN ('queued','enqueue_failed');
CREATE TABLE consumed_confirmations (
  org_id text NOT NULL, nonce uuid NOT NULL, expires_at timestamptz NOT NULL,
  PRIMARY KEY (org_id, nonce)
);
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['suppliers','supplier_catalog','purchase_orders',
    'purchase_order_lines','price_imports','price_import_rows','consumed_confirmations'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY company_rows ON %I USING (org_id = current_setting(''app.tenant_id'', true)) WITH CHECK (org_id = current_setting(''app.tenant_id'', true))', name);
  END LOOP;
END $$;
COMMIT;
