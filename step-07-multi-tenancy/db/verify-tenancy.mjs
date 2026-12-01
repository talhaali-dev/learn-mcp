import assert from 'node:assert/strict';
import pg from 'pg';

const sharedUrl = process.env.NEON_URL;
if (!sharedUrl) throw new Error('Set NEON_URL to the shared connector URL.');
const dedicatedUrl = process.env.ENTERPRISE_NEON_URL ?? (() => {
  // Local Step 07 has two databases on one branch. Production may use another project.
  const url = new URL(sharedUrl);
  url.pathname = '/stockroom_enterprise';
  return url.toString();
})();
if (dedicatedUrl === sharedUrl) throw new Error('The two database URLs must differ.');

for (const [name, connectionString] of [['shared', sharedUrl], ['enterprise', dedicatedUrl]]) {
  const db = new pg.Client({ connectionString });
  await db.connect();
  try {
    const role = (await db.query('SELECT current_user AS role')).rows[0].role;
    assert.equal(role, 'stockroom_connector');
    await db.query('BEGIN');
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [`step07-${name}-a`]);
    await db.query('INSERT INTO company_settings (org_id) VALUES ($1)', [`step07-${name}-a`]);
    const own = await db.query('SELECT org_id FROM company_settings');
    assert.ok(own.rows.some((row) => row.org_id === `step07-${name}-a`));
    await db.query('ROLLBACK');

    await db.query('BEGIN');
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [`step07-${name}-b`]);
    const other = await db.query('SELECT org_id FROM company_settings');
    assert.ok(other.rows.every((row) => row.org_id === `step07-${name}-b`));
    await assert.rejects(db.query('INSERT INTO company_settings (org_id) VALUES ($1)', [`step07-${name}-a`]), /row-level security/i);
    await db.query('ROLLBACK');
    const unset = await db.query('SELECT org_id FROM company_settings');
    assert.equal(unset.rows.length, 0);
    console.log(`${name}: settings RLS and restricted connector passed`);
  } finally {
    await db.end();
  }
}
