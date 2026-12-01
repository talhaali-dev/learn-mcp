CREATE TABLE company_playbooks (
  org_id text PRIMARY KEY,
  sales_targets text NOT NULL CHECK (length(sales_targets) BETWEEN 1 AND 2000),
  product_terms text NOT NULL CHECK (length(product_terms) BETWEEN 1 AND 2000),
  sign_off_steps text NOT NULL CHECK (length(sign_off_steps) BETWEEN 1 AND 2000),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE company_playbooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_playbooks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_rows ON company_playbooks TO stockroom_connector
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE ON company_playbooks TO stockroom_connector;
