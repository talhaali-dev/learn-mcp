import pg, { type Client } from 'pg';

export type Db = Client;

// A transaction keeps SET LOCAL attached to the same pooled connection.
export async function forTenant<T>(bindings: Env, orgId: string, fn: (db: Db) => Promise<T>): Promise<T> {
  const connectionString = bindings.NEON_URL ?? bindings.HYPERDRIVE?.connectionString;
  if (!connectionString) throw new Error('Database connection is not configured.');
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
}
