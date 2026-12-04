import pg, { type Client } from 'pg';
import { traceOperation } from './telemetry';
import type { TenantContext } from './tenant';

export type Db = Client;

export async function forTenant<T>(
  bindings: Env,
  { orgId }: Pick<TenantContext, "orgId">,
  run: (db: Client) => Promise<T>,
): Promise<T> {
  const connectionString = bindings.HYPERDRIVE?.connectionString ?? bindings.NEON_URL;
  if (!connectionString) throw new Error('Inventory database is unavailable.');
  return traceOperation('inventory.transaction', async () => {
    const client = new pg.Client({ connectionString });
    try {
      await client.connect();
      await client.query('BEGIN');
      try {
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
        const result = await run(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    } finally {
      await client.end();
    }
  }, { 'db.system': 'postgresql' });
}
