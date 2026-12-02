CREATE TABLE reports (
  org_id text NOT NULL,
  report_id text NOT NULL,
  user_id text NOT NULL,
  report_year integer NOT NULL CHECK (report_year BETWEEN 2000 AND 2100),
  phase text NOT NULL,
  state text NOT NULL CHECK (state IN ('running', 'awaiting_approval', 'published', 'refused')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  PRIMARY KEY (org_id, report_id)
);

CREATE TABLE report_summaries (
  org_id text NOT NULL,
  report_id text NOT NULL,
  period date NOT NULL,
  dimension text NOT NULL CHECK (dimension IN ('month', 'product', 'customer')),
  entity_id text NOT NULL,
  revenue numeric(16,2) NOT NULL,
  order_count integer NOT NULL,
  PRIMARY KEY (org_id, report_id, period, dimension, entity_id),
  FOREIGN KEY (org_id, report_id) REFERENCES reports (org_id, report_id)
);

CREATE INDEX reports_by_user ON reports (org_id, user_id, created_at DESC);
GRANT SELECT, INSERT, UPDATE, DELETE ON reports, report_summaries TO stockroom_connector;
ALTER TABLE reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE reports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_rows ON reports TO stockroom_connector
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
ALTER TABLE report_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_summaries FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_rows ON report_summaries TO stockroom_connector
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
