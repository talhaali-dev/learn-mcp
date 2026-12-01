CREATE TABLE imports (
  org_id text NOT NULL,
  import_id text NOT NULL,
  user_id text NOT NULL,
  total_rows integer NOT NULL CHECK (total_rows > 0),
  state text NOT NULL CHECK (state IN ('running', 'finished', 'refused', 'enqueue_failed')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, import_id)
);

CREATE TABLE import_rows (
  org_id text NOT NULL,
  import_id text NOT NULL,
  row_no integer NOT NULL CHECK (row_no > 0),
  state text NOT NULL CHECK (state IN ('done', 'failed')),
  reason text,
  PRIMARY KEY (org_id, import_id, row_no),
  FOREIGN KEY (org_id, import_id) REFERENCES imports (org_id, import_id)
);

CREATE INDEX imports_by_user ON imports (org_id, user_id, created_at DESC);
GRANT SELECT, INSERT, UPDATE, DELETE ON imports, import_rows TO stockroom_connector;
ALTER TABLE imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE imports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_rows ON imports TO stockroom_connector
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
ALTER TABLE import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_rows FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_rows ON import_rows TO stockroom_connector
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
