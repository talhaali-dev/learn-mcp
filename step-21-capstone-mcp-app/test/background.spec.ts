import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { expect, test, vi } from 'vitest';
import { recordReminder, transitionApproval } from '../src/approval';
import { forTenant } from '../src/db';
import { consumeImport, getImport, startImport, type ImportMessage } from '../src/imports';
import type { TenantContext } from '../src/tenant';

vi.mock('cloudflare:workers', () => ({
  WorkflowEntrypoint: class {},
  tracing: {
    enterSpan: (_name: string, run: (span: { setAttribute(): void; setAttributes(): void; setStatus(): void }) => unknown) =>
      run({ setAttribute() {}, setAttributes() {}, setStatus() {} }),
  },
}));

const connector = process.env.INVENTORY_TEST_DATABASE_URL;
const fixture = process.env.INVENTORY_FIXTURE_DATABASE_URL;

test.skipIf(!connector || !fixture)('background work rechecks authority, deduplicates rows, and persists reminders', async () => {
  const orgId = 'company-' + crypto.randomUUID();
  const otherOrg = 'other-' + crypto.randomUUID();
  const manager: TenantContext = { orgId,userId:'manager',role:'manager' };
  const buyer = { orgId,userId:'buyer',role:'staff' };
  const users = new Map<string,string>([[manager.userId,'admin'],[buyer.userId,'member']]);
  const messages: ImportMessage[] = [];
  const env = {
    NEON_URL:connector,
    AUTH_DB:{ prepare:() => ({ bind:(_org: unknown,id: string) => ({
      first:async () => users.has(id) ? { role:users.get(id) } : null,
    }) }) },
    PRICE_IMPORTS:{ sendBatch:async (batch: { body: ImportMessage }[]) => messages.push(...batch.map(({ body }) => body)) },
  } as unknown as Env;
  const db = new pg.Client({ connectionString:fixture });
  await db.connect();
  try {
    const sql = await readFile(new URL('../db/seed-stock.sql',import.meta.url),'utf8');
    await db.query(sql.replaceAll(":'company_a'", "'" + orgId + "'").replaceAll(":'company_b'", "'" + otherOrg + "'"));
  } finally {
    await db.end();
  }

  const first = await startImport(env,manager,'NORTH','sku,price_minor\nBX-100,400\nTP-300,300');
  const initial = messages.shift()!;
  await consumeImport(env,{ ...initial,rows:[2] },false);
  users.set('manager','member');
  await consumeImport(env,{ ...initial,rows:[3] },false);
  const stopped = await getImport(env,manager,first.id);
  expect(stopped).toMatchObject({ state:'stopped',applied:1,failed:1 });
  expect(stopped.errors[0].error).toBe('Importer is no longer a manager.');

  users.set('manager','admin');
  const fresh = await startImport(env,manager,'NORTH','sku,price_minor\nBX-100,450');
  const complete = messages.shift()!;
  await consumeImport(env,complete,false);
  await forTenant(env,manager,(sql) => sql.query(
    "UPDATE supplier_catalog SET price_minor=520 WHERE org_id=$1 AND supplier_code='NORTH' AND sku='BX-100'",[orgId]));
  await consumeImport(env,complete,false);
  expect(await getImport(env,manager,fresh.id)).toMatchObject({ state:'complete',applied:1 });
  const price = await forTenant(env,manager,(sql) => sql.query(
    "SELECT price_minor FROM supplier_catalog WHERE org_id=$1 AND supplier_code='NORTH' AND sku='BX-100'",[orgId]));
  expect(price.rows[0].price_minor).toBe(520);

  const deniedRun = await startImport(env,manager,'NORTH','sku,price_minor\nBX-100,420');
  users.delete('manager');
  await consumeImport(env,messages.shift()!,false);
  expect(await getImport(env,manager,deniedRun.id)).toMatchObject({ state:'stopped',applied:0,failed:1 });

  const dead = await startImport(env,manager,'NORTH','sku,price_minor\nBX-100,420');
  users.set('manager','admin');
  await consumeImport(env,messages.shift()!,true);
  expect(await getImport(env,manager,dead.id)).toMatchObject({ state:'complete',applied:0,failed:1,
    errors:[{ row:2,error:'Queue retry limit reached.' }] });

  async function order() {
    const orderId = crypto.randomUUID();
    const runId = crypto.randomUUID();
    await forTenant(env,buyer,(sql) => sql.query(`INSERT INTO purchase_orders
      (org_id,order_id,supplier_code,buyer_id,status,approver_id,workflow_id)
      VALUES ($1,$2,'NORTH','buyer','approval_pending','manager',$3)`,[orgId,orderId,runId]));
    return { orderId,runId,envelope:{ orgId,userId:'buyer',requestId:crypto.randomUUID() } };
  }
  const demoted = await order();
  users.set('manager','member');
  expect(await transitionApproval(env,demoted,false)).toBe('stopped');
  users.set('manager','admin');
  const removed = await order();
  users.delete('buyer');
  expect(await transitionApproval(env,removed,false)).toBe('stopped');
  users.set('buyer','member');
  const approved = await order();
  expect(await transitionApproval(env,approved,false)).toBe('approved');
  async function makeOverdue(orderId: string) {
    await forTenant(env,buyer,(sql) => sql.query("UPDATE purchase_orders SET delivery_due_at=now()-interval '1 day' WHERE org_id=$1 AND order_id=$2",
      [orgId,orderId]));
  }
  await recordReminder(env,approved);
  const early = await forTenant(env,buyer,(sql) => sql.query('SELECT reminder_at FROM purchase_orders WHERE org_id=$1 AND order_id=$2',
    [orgId,approved.orderId]));
  expect(early.rows[0].reminder_at).toBeNull();
  await makeOverdue(approved.orderId);
  await recordReminder(env,approved);
  await recordReminder(env,approved);
  const latest = await forTenant(env,buyer,(sql) => sql.query(
    'SELECT status,reminder_at FROM purchase_orders WHERE org_id=$1 AND order_id=$2',[orgId,approved.orderId]));
  expect(latest.rows[0]).toMatchObject({ status:'approved',reminder_at:expect.any(Date) });
  const suppressed = await order();
  expect(await transitionApproval(env,suppressed,false)).toBe('approved');
  await makeOverdue(suppressed.orderId);
  users.set('manager','member');
  await recordReminder(env,suppressed);
  const result = await forTenant(env,buyer,(sql) => sql.query(
    'SELECT reminder_at FROM purchase_orders WHERE org_id=$1 AND order_id=$2',[orgId,suppressed.orderId]));
  expect(result.rows[0].reminder_at).toBeNull();
}, 20000);
