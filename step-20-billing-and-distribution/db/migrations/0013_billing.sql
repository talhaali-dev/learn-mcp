CREATE TABLE billing_plans (
  plan text PRIMARY KEY,
  monthly_limit integer NOT NULL CHECK (monthly_limit > 0)
);
INSERT INTO billing_plans (plan, monthly_limit) VALUES ('free', 100), ('pro', 2000), ('team', 10000);

CREATE TABLE billing_accounts (
  org_id text PRIMARY KEY,
  plan text NOT NULL DEFAULT 'free' REFERENCES billing_plans(plan),
  stripe_customer_id text UNIQUE,
  stripe_subscription_id text UNIQUE,
  stripe_subscription_status text,
  stripe_event_time bigint NOT NULL DEFAULT 0,
  entitlement_revision integer NOT NULL DEFAULT 0
);
CREATE TABLE billing_checkouts (
  org_id text NOT NULL,
  attempt_id uuid NOT NULL,
  plan text NOT NULL REFERENCES billing_plans(plan),
  expires_at bigint NOT NULL,
  session_id text UNIQUE,
  checkout_url text,
  PRIMARY KEY (org_id, attempt_id),
  FOREIGN KEY (org_id) REFERENCES billing_accounts(org_id)
);
CREATE TABLE billing_events (
  org_id text NOT NULL,
  event_id text NOT NULL,
  PRIMARY KEY (org_id, event_id),
  FOREIGN KEY (org_id) REFERENCES billing_accounts(org_id)
);

DO $$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['billing_accounts', 'billing_checkouts', 'billing_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', target);
    EXECUTE format('CREATE POLICY tenant_rows ON public.%I TO stockroom_connector USING (org_id = current_setting(''app.tenant_id'', true)) WITH CHECK (org_id = current_setting(''app.tenant_id'', true))', target);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO stockroom_connector', target);
  END LOOP;
END $$;
GRANT SELECT ON billing_plans TO stockroom_connector;

-- The signed webhook knows a provider ID before it knows a tenant. The
-- connector gets only the company ID through this narrow lookup.
CREATE POLICY billing_webhook_checkout_lookup ON billing_checkouts FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY billing_webhook_subscription_lookup ON billing_accounts FOR SELECT TO CURRENT_USER USING (true);

CREATE FUNCTION billing_webhook_company(kind text, provider_id text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
  SELECT org_id FROM public.billing_checkouts WHERE kind = 'session' AND session_id = provider_id
  UNION ALL
  SELECT org_id FROM public.billing_accounts WHERE kind = 'subscription' AND stripe_subscription_id = provider_id
$$;
REVOKE ALL ON FUNCTION billing_webhook_company(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing_webhook_company(text, text) TO stockroom_connector;
