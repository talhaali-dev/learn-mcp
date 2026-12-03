-- Auth and routing metadata are kept together so a token can be checked before opening Neon.
CREATE TABLE tenants (
  org_id TEXT PRIMARY KEY REFERENCES organization(id) ON DELETE CASCADE,
  tier TEXT NOT NULL CHECK (tier IN ('shared', 'enterprise')),
  database_binding TEXT NOT NULL CHECK (
    (tier = 'shared' AND database_binding = 'HYPERDRIVE') OR
    (tier = 'enterprise' AND database_binding = 'ENTERPRISE_HYPERDRIVE')
  )
);
