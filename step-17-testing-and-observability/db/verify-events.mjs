import assert from 'node:assert/strict';
import pg from 'pg';

for (const [name, connectionString] of [
  ['shared', process.env.NEON_URL], ['enterprise', process.env.ENTERPRISE_NEON_URL],
]) {
  if (!connectionString) throw new Error(`Set the ${name} connector URL first.`);
  const db = new pg.Client({ connectionString });
  await db.connect();
  try {
    const policy = (await db.query(`SELECT c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c WHERE c.oid = 'public.sales_events'::regclass`)).rows[0];
    assert.equal(policy.relrowsecurity, true);
    assert.equal(policy.relforcerowsecurity, true);
    await db.query('BEGIN');
    const org = `event-check-${crypto.randomUUID()}`;
    const eventId = `order.created:${crypto.randomUUID()}`;
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [org]);
    for (let i = 0; i < 2; i++) await db.query(`INSERT INTO sales_events (org_id, event_id, name, data)
      VALUES ($1, $2, 'order.created', '{"orderId":"probe","total":"1.00","customerName":"Probe"}')
      ON CONFLICT (org_id, event_id) DO NOTHING`, [org, eventId]);
    const own = await db.query('SELECT count(*)::int AS n FROM sales_events WHERE event_id = $1', [eventId]);
    assert.equal(own.rows[0].n, 1, 'duplicate event must not be recorded');
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [`other-${org}`]);
    const foreign = await db.query('SELECT count(*)::int AS n FROM sales_events WHERE event_id = $1', [eventId]);
    assert.equal(foreign.rows[0].n, 0, 'another company must not read the event');
    await db.query('ROLLBACK');
    console.log(`${name}: sales event RLS and duplicate recording passed`);
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    await db.end();
  }
}
