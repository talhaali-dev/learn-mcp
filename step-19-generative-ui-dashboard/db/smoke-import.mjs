import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import pg from 'pg';
import esbuild from 'esbuild';

loadEnvFile('.dev.vars');
if (!process.env.NEON_URL) throw new Error('Set NEON_URL in .dev.vars to this step\'s connector URL.');
await esbuild.build({ entryPoints: ['src/imports.ts'], bundle: true, platform: 'node',
  format: 'esm', packages: 'external', alias: { 'cloudflare:workers': resolve('db/workflow-test-base.mjs') }, outfile: '.wrangler/imports-smoke.mjs' });
const { startImport, consumeImport, importStatus } = await import('../.wrangler/imports-smoke.mjs');

const orgId = 'demo-stockroom';
const userId = `smoke-${crypto.randomUUID()}`;
const ctx = { orgId, userId, role: 'member', tier: 'shared', databaseBinding: 'HYPERDRIVE' };
const client = new pg.Client({ connectionString: process.env.NEON_URL });
await client.connect();
const created = [];
let role = 'member';
const messages = [];
const bindings = {
  NEON_URL: process.env.NEON_URL,
  ORDER_IMPORTS: { sendBatch: async (batch) => { messages.push(...batch.map((item) => item.body)); } },
  AUTH_DB: {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            run: async () => ({}),
            first: async () => {
              if (sql.includes('SELECT m.role, t.tier')) {
                return role && args[0] === orgId && args[1] === userId
                  ? { role, tier: 'shared', database_binding: 'HYPERDRIVE' } : null;
              }
              if (sql.includes('SELECT tier, database_binding FROM tenants'))
                return { tier: 'shared', database_binding: 'HYPERDRIVE' };
              throw new Error('Unexpected auth query in import smoke test.');
            },
          };
        },
      };
    },
  },
};

try {
  await client.query('BEGIN');
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
  const customer = (await client.query('SELECT customer_id FROM customers ORDER BY customer_id LIMIT 1')).rows[0];
  const product = (await client.query('SELECT product_id FROM products ORDER BY product_id LIMIT 1')).rows[0];
  await client.query('ROLLBACK');
  assert.ok(customer && product, 'Demo catalog rows are required.');

  const header = 'customer_id,ordered_at,product_id,quantity';
  const valid = `${customer.customer_id},2026-12-01,${product.product_id},2`;
  const bad = `${customer.customer_id},2026-12-01,missing-product,1`;
  const first = await startImport(bindings, ctx, `${header}\n${valid}\n${bad}`);
  created.push(first.importId);
  assert.equal(messages.length, 1);
  await consumeImport(bindings, messages.shift());
  const duplicate = { envelope: { orgId, userId, requestId: crypto.randomUUID() },
    importId: first.importId, rows: [{ rowNo: 1, fields: valid.split(',') }, { rowNo: 2, fields: bad.split(',') }] };
  await consumeImport(bindings, duplicate);
  const status = await importStatus(bindings, ctx, first.importId);
  assert.deepEqual([status.state, status.done, status.failed], ['finished', 1, 1]);
  assert.match(status.failures[0].reason, /Customer or product/);

  const removed = await startImport(bindings, ctx, `${header}\n${valid}`);
  created.push(removed.importId);
  role = null;
  await consumeImport(bindings, messages.shift());
  assert.equal((await importStatus(bindings, ctx, removed.importId)).state, 'refused');

  role = 'member';
  const demoted = await startImport(bindings, ctx, `${header}\n${valid}`);
  created.push(demoted.importId);
  role = 'viewer';
  await consumeImport(bindings, messages.shift());
  assert.equal((await importStatus(bindings, ctx, demoted.importId)).state, 'refused');
  console.log('Import smoke passed: valid and bad rows, duplicate delivery, removal and demotion.');
} finally {
  await client.query('BEGIN');
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
  for (const id of created) {
    await client.query('DELETE FROM order_items WHERE org_id = $1 AND order_id = $2',
      [orgId, `IMP-${id}-1`]);
    await client.query('DELETE FROM orders WHERE org_id = $1 AND order_id = $2',
      [orgId, `IMP-${id}-1`]);
    await client.query('DELETE FROM import_rows WHERE org_id = $1 AND import_id = $2', [orgId, id]);
    await client.query('DELETE FROM imports WHERE org_id = $1 AND import_id = $2', [orgId, id]);
  }
  await client.query('COMMIT');
  await client.end();
}
