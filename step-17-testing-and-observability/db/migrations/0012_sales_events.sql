CREATE TABLE sales_events (
  org_id text NOT NULL,
  sequence bigint GENERATED ALWAYS AS IDENTITY,
  event_id text NOT NULL,
  name text NOT NULL CHECK (name IN ('order.created', 'sales.threshold_reached')),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  data jsonb NOT NULL,
  dispatched_at timestamptz,
  PRIMARY KEY (org_id, sequence),
  UNIQUE (org_id, event_id)
);
CREATE INDEX sales_events_pending ON sales_events (org_id, sequence) WHERE dispatched_at IS NULL;
ALTER TABLE sales_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_rows ON sales_events TO stockroom_connector
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON sales_events TO stockroom_connector;
GRANT USAGE, SELECT ON SEQUENCE sales_events_sequence_seq TO stockroom_connector;
