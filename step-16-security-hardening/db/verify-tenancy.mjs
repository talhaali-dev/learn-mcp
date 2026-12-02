import assert from 'node:assert/strict';
import pg from 'pg';

const sharedUrl = process.env.NEON_URL;
if (!sharedUrl) throw new Error('Set NEON_URL to the shared connector URL.');
const dedicatedUrl = process.env.ENTERPRISE_NEON_URL ?? (() => {
  // Local Step 08 has two databases on one branch. Production may use another project.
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
    await db.query('BEGIN');
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [`step10-${name}-a`]);
    await db.query(`INSERT INTO company_playbooks (org_id, sales_targets, product_terms, sign_off_steps)
      VALUES ($1, '10000 monthly', 'Cartons', 'Manager approval')`, [`step10-${name}-a`]);
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [`step10-${name}-b`]);
    const foreignPlaybook = await db.query('SELECT org_id FROM company_playbooks');
    assert.equal(foreignPlaybook.rows.length, 0);
    await assert.rejects(db.query(`INSERT INTO company_playbooks
      (org_id, sales_targets, product_terms, sign_off_steps) VALUES ($1, '1', '1', '1')`,
      [`step10-${name}-a`]), /row-level security/i);
    await db.query('ROLLBACK');
    const unsetPlaybook = await db.query('SELECT org_id FROM company_playbooks');
    assert.equal(unsetPlaybook.rows.length, 0);
    const vector = `[1,${Array(1023).fill(0).join(',')}]`;
    await db.query('BEGIN');
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [`step08-${name}-a`]);
    await db.query('INSERT INTO policy_documents (org_id, document_id, title) VALUES ($1,$2,$3)', [`step08-${name}-a`, 'probe', 'Probe']);
    await db.query(`INSERT INTO policy_passages (org_id,document_id,line,content,embedding)
      VALUES ($1,$2,1,'Private passage',$3::vector)`, [`step08-${name}-a`, 'probe', vector]);
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [`step08-${name}-b`]);
    const foreign = await db.query('SELECT document_id FROM policy_documents');
    const foreignPassages = await db.query('SELECT content FROM policy_passages');
    assert.equal(foreign.rows.length, 0);
    assert.equal(foreignPassages.rows.length, 0);
    await assert.rejects(db.query('INSERT INTO policy_documents (org_id, document_id, title) VALUES ($1,$2,$3)',
      [`step08-${name}-a`, 'wrong', 'Wrong']), /row-level security/i);
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [`step14-${name}-a`]);
    const importId = crypto.randomUUID();
    const reportId = crypto.randomUUID();
    await db.query(`INSERT INTO imports (org_id, import_id, user_id, total_rows, state)
      VALUES ($1, $2, 'tester', 1, 'running')`, [`step14-${name}-a`, importId]);
    await db.query(`INSERT INTO import_rows (org_id, import_id, row_no, state)
      VALUES ($1, $2, 1, 'done')`, [`step14-${name}-a`, importId]);
    await db.query(`INSERT INTO reports (org_id, report_id, user_id, report_year, end_year, phase, state)
      VALUES ($1, $2, 'tester', 2026, 2026, 'queued', 'running')`, [`step14-${name}-a`, reportId]);
    await db.query(`INSERT INTO report_summaries
      (org_id, report_id, period, dimension, entity_id, revenue, order_count)
      VALUES ($1, $2, '2026-01-01', 'month', '', 1, 1)`, [`step14-${name}-a`, reportId]);
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [`step14-${name}-b`]);
    for (const table of ['imports', 'import_rows', 'reports', 'report_summaries']) {
      assert.equal((await db.query(`SELECT count(*)::integer AS n FROM ${table}`)).rows[0].n, 0, table);
    }
    await assert.rejects(db.query(`INSERT INTO reports (org_id, report_id, user_id, report_year, end_year, phase, state)
      VALUES ($1, $2, 'tester', 2026, 2026, 'queued', 'running')`, [`step14-${name}-a`, crypto.randomUUID()]), /row-level security/i);
    await db.query('ROLLBACK');
    console.log(`${name}: settings, playbooks, passages, documents, imports and reports RLS passed`);
  } finally {
    await db.end();
  }
}
