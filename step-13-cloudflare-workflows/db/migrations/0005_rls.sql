-- The connector has no schema ownership or BYPASSRLS privilege.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockroom_connector') THEN
    CREATE ROLE stockroom_connector LOGIN;
  END IF;
END $$;
ALTER ROLE stockroom_connector NOBYPASSRLS;
GRANT USAGE ON SCHEMA public, staging TO stockroom_connector;
GRANT SELECT ON ALL TABLES IN SCHEMA staging TO stockroom_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO stockroom_connector;
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public, staging FROM stockroom_connector;

DO $$
DECLARE target record;
BEGIN
  FOR target IN
    SELECT n.nspname AS schema_name, c.relname AS table_name
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind = 'r' AND n.nspname IN ('public', 'staging')
      AND c.relname <> 'schema_migrations'
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', target.schema_name, target.table_name);
    EXECUTE format('ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY', target.schema_name, target.table_name);
    EXECUTE format('CREATE POLICY tenant_rows ON %I.%I TO stockroom_connector USING (org_id = current_setting(''app.tenant_id'', true)) WITH CHECK (org_id = current_setting(''app.tenant_id'', true))', target.schema_name, target.table_name);
  END LOOP;
END $$;
