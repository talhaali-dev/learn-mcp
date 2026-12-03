import pg, { type Client } from 'pg';
import { traceOperation } from './telemetry';
import type { TenantContext } from './tenant';

export type Db = Client;

export function tenantConnection(bindings: Env, ctx: TenantContext): string {
  if (ctx.tier === 'enterprise') {
    if (ctx.databaseBinding !== 'ENTERPRISE_HYPERDRIVE')
      throw new Error('Enterprise database is not configured.');
    const connection = bindings.ENTERPRISE_HYPERDRIVE?.connectionString ?? bindings.ENTERPRISE_NEON_URL;
    if (!connection) throw new Error('Enterprise database is not configured.');
    return connection;
  }
  if (ctx.databaseBinding !== 'HYPERDRIVE') throw new Error('Invalid shared database route.');
  const connection = bindings.HYPERDRIVE?.connectionString ?? bindings.NEON_URL;
  if (!connection) throw new Error('Shared database is not configured.');
  return connection;
}

// One transaction and one SET LOCAL per call, including dedicated databases.
export async function forTenant<T>(bindings: Env, ctx: TenantContext, fn: (db: Db) => Promise<T>): Promise<T> {
  return traceOperation('neon.transaction', async () => {
    const client = new pg.Client({ connectionString: tenantConnection(bindings, ctx) });
    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [ctx.orgId]);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      await client.end();
    }
  }, { 'db.system': 'postgresql', 'stockroom.tenant_tier': ctx.tier });
}
