-- Run as the migration owner with psql -v connector=YOUR_CONNECTOR_ROLE.
GRANT SELECT ON products, suppliers, billing_plans TO :"connector";
GRANT SELECT, INSERT ON stock_movements, purchase_order_lines, billing_events TO :"connector";
GRANT SELECT, INSERT, UPDATE ON supplier_catalog, purchase_orders, price_imports, price_import_rows,
  billing_accounts, billing_checkouts TO :"connector";
GRANT INSERT, DELETE, SELECT ON consumed_confirmations TO :"connector";
GRANT EXECUTE ON FUNCTION billing_webhook_company(text, text) TO :"connector";
