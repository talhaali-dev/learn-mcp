BEGIN;

SELECT set_config('app.tenant_id', :'company_a', true);
INSERT INTO products (org_id, sku, name, reorder_point) VALUES
  (:'company_a', 'BX-100', 'Small shipping carton', 24),
  (:'company_a', 'LB-200', 'Thermal shipping labels', 18),
  (:'company_a', 'TP-300', 'Kraft packing tape', 12)
ON CONFLICT DO NOTHING;

INSERT INTO stock_movements (org_id, movement_id, sku, quantity_delta) VALUES
  (:'company_a', '3a9662d2-9301-46f4-ab4a-e2a9f6ee0001', 'BX-100', 8),
  (:'company_a', '3a9662d2-9301-46f4-ab4a-e2a9f6ee0002', 'TP-300', 30)
ON CONFLICT DO NOTHING;

SELECT set_config('app.tenant_id', :'company_b', true);
INSERT INTO products (org_id, sku, name, reorder_point) VALUES
  (:'company_b', 'BX-100', 'Small shipping carton', 24),
  (:'company_b', 'WR-400', 'Pallet stretch wrap', 10)
ON CONFLICT DO NOTHING;

INSERT INTO stock_movements (org_id, movement_id, sku, quantity_delta) VALUES
  (:'company_b', '3a9662d2-9301-46f4-ab4a-e2a9f6ee0003', 'BX-100', 17)
ON CONFLICT DO NOTHING;

COMMIT;

BEGIN;
SELECT set_config('app.tenant_id', :'company_a', true);
INSERT INTO suppliers (org_id,supplier_code,name) VALUES (:'company_a','NORTH','Northline Packaging') ON CONFLICT DO NOTHING;
INSERT INTO supplier_catalog (org_id,supplier_code,sku,price_minor) VALUES
  (:'company_a','NORTH','BX-100',149), (:'company_a','NORTH','LB-200',1350), (:'company_a','NORTH','TP-300',389)
ON CONFLICT DO NOTHING;
SELECT set_config('app.tenant_id', :'company_b', true);
INSERT INTO suppliers (org_id,supplier_code,name) VALUES (:'company_b','NORTH','Northline Wholesale') ON CONFLICT DO NOTHING;
INSERT INTO supplier_catalog (org_id,supplier_code,sku,price_minor) VALUES
  (:'company_b','NORTH','BX-100',227), (:'company_b','NORTH','WR-400',1199)
ON CONFLICT DO NOTHING;
COMMIT;
