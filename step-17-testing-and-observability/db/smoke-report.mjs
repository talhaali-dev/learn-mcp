import assert from 'node:assert/strict';
import { loadEnvFile } from 'node:process';
import { resolve } from 'node:path';
import pg from 'pg';
import esbuild from 'esbuild';

loadEnvFile('.dev.vars');
if (!process.env.NEON_URL) throw new Error('Set NEON_URL in .dev.vars to Step 17\'s connector URL.');
await esbuild.build({ entryPoints: ['src/reports.ts'], bundle: true, platform: 'node',
  format: 'esm', packages: 'external',
  alias: { 'cloudflare:workers': resolve('db/workflow-test-base.mjs') },
  outfile: '.wrangler/reports-smoke.mjs' });
const { SalesReportWorkflow, startSalesReport, approveSalesReport, getSalesReport } =
  await import('../.wrangler/reports-smoke.mjs');

const orgId = 'demo-stockroom';
const starterId = `report-starter-${crypto.randomUUID()}`;
const adminId = `report-admin-${crypto.randomUUID()}`;
const starter = { orgId, userId: starterId, role: 'member', tier: 'shared', databaseBinding: 'HYPERDRIVE' };
const admin = { ...starter, userId: adminId, role: 'admin' };
const roles = new Map([[starterId, 'member'], [adminId, 'admin']]);
const runs = new Map();
const approvals = new Map();
const bindings = {
  NEON_URL: process.env.NEON_URL,
  AUTH_DB: {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            run: async () => ({}),
            first: async () => {
              if (sql.includes('SELECT m.role, t.tier')) {
                const role = roles.get(args[1]);
                return role && args[0] === orgId
                  ? { role, tier: 'shared', database_binding: 'HYPERDRIVE' } : null;
              }
              if (sql.includes('SELECT tier, database_binding FROM tenants'))
                return { tier: 'shared', database_binding: 'HYPERDRIVE' };
              throw new Error('Unexpected auth query in report smoke test.');
            },
          };
        },
      };
    },
  },
  SALES_REPORT: {
    create: async ({ id, params }) => { runs.set(id, params); return { id }; },
    get: async (id) => ({
      status: async () => ({ status: 'running' }),
      sendEvent: async (event) => { approvals.set(id, event); },
    }),
  },
};
const created = [];
const client = new pg.Client({ connectionString: process.env.NEON_URL });
await client.connect();
try {
  for (const scenario of ['publish', 'demote-approver', 'remove-starter']) {
    roles.set(starterId, 'member');
    roles.set(adminId, 'admin');
    const { reportId } = await startSalesReport(bindings, starter, 2026);
    created.push(reportId);
    const step = {
      do: async (name, callback) => {
        if (scenario === 'remove-starter' && name === 'read month 2') roles.delete(starterId);
        return callback();
      },
      sleep: async () => {},
      waitForEvent: async () => {
        await approveSalesReport(bindings, admin, reportId);
        assert.equal(approvals.get(reportId)?.type, 'report-approval');
        if (scenario === 'demote-approver') roles.set(adminId, 'viewer');
        return { payload: approvals.get(reportId).payload };
      },
    };
    const workflow = new SalesReportWorkflow(bindings);
    const result = await workflow.run({ payload: runs.get(reportId) }, step);
    const status = await getSalesReport(bindings, starter, reportId);
    const expected = scenario === 'publish' ? 'published' : 'refused';
    assert.equal(result.state, expected, scenario);
    assert.equal(status.state, expected, scenario);
    if (scenario === 'publish') assert.equal(status.monthly.length, 12);
  }
  console.log('Report smoke passed: monthly SQL, publication, approver demotion and starter removal.');
} finally {
  await client.query('BEGIN');
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
  for (const id of created) {
    await client.query('DELETE FROM report_summaries WHERE org_id = $1 AND report_id = $2', [orgId, id]);
    await client.query('DELETE FROM reports WHERE org_id = $1 AND report_id = $2', [orgId, id]);
  }
  await client.query('COMMIT');
  await client.end();
}
