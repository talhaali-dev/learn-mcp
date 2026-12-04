import { z } from 'zod';
import { parseCsv } from './csv';
import { forTenant } from './db';
import { code, InventoryError } from './purchasing';
import { isAdmin, resolveEnvelope, tenantEnvelope, type TenantContext } from './tenant';

export const importInput = z.strictObject({ supplier: code, csv: z.string().min(17).max(64_000) });
export const importIdInput = z.strictObject({ importId: z.uuid() });
const messageSchema = z.strictObject({
  envelope: z.strictObject({ orgId: z.string().min(1).max(128), userId: z.string().min(1).max(128), requestId: z.uuid() }),
  importId: z.uuid(),
  rows: z.array(z.number().int().min(2).max(64000)).min(1).max(25),
});
export type ImportMessage = z.output<typeof messageSchema>;

export async function enqueueImport(env: Env, actor: TenantContext, importId: string) {
  if (!isAdmin(actor)) throw new InventoryError('Only managers can submit an import.');
  const pending = await forTenant(env, actor, async (db) => {
    const job = await db.query(`UPDATE price_imports SET state='queued'
      WHERE org_id=$1 AND import_id=$2 AND user_id=$3 AND state IN ('queued','enqueue_failed') RETURNING 1`,
    [actor.orgId,importId,actor.userId]);
    if (!job.rowCount) throw new InventoryError('Only the manager who started an unfinished import can resume it.');
    const result = await db.query<{ row_no: number }>(`SELECT row_no FROM price_import_rows
      WHERE org_id=$1 AND import_id=$2 AND state='pending' ORDER BY row_no`, [actor.orgId,importId]);
    return result.rows.map(({ row_no }) => row_no);
  });
  const envelope = tenantEnvelope(actor);
  const messages = [];
  for (let index = 0; index < pending.length; index += 25) {
    messages.push({ body: { envelope, importId, rows: pending.slice(index,index+25) } });
  }
  if (messages.length === 0) return;
  try {
    await env.PRICE_IMPORTS.sendBatch(messages);
  } catch {
    await forTenant(env, actor, (db) => db.query(`UPDATE price_imports SET state='enqueue_failed'
      WHERE org_id=$1 AND import_id=$2 AND state='queued'`, [actor.orgId,importId]));
  }
}

export async function startImport(env: Env, actor: TenantContext, supplier: string, csv: string) {
  if (!isAdmin(actor)) throw new InventoryError('Only managers can submit an import.');
  let rows: ReturnType<typeof parseCsv>;
  try { rows = parseCsv(csv); } catch (error) {
    throw new InventoryError(error instanceof Error ? error.message : 'Invalid CSV.');
  }
  const id = crypto.randomUUID();
  const seen = new Set<string>();
  const prepared = rows.map(({ fields,row }) => {
    const sku = fields[0]?.trim();
    const duplicate = seen.has(sku);
    seen.add(sku);
    return { row_no: row, fields, state: duplicate ? 'failed' : 'pending', error: duplicate ? 'Duplicate SKU in file.' : null };
  });
  await forTenant(env, actor, async (db) => {
    const exists = await db.query('SELECT 1 FROM suppliers WHERE org_id=$1 AND supplier_code=$2', [actor.orgId,supplier]);
    if (!exists.rowCount) throw new InventoryError('Supplier not found.');
    const inserted = await db.query(`INSERT INTO price_imports (org_id,import_id,supplier_code,user_id) VALUES ($1,$2,$3,$4)
      ON CONFLICT (org_id,supplier_code) WHERE state IN ('queued','enqueue_failed') DO NOTHING`,
    [actor.orgId,id,supplier,actor.userId]);
    if (!inserted.rowCount) {
      const active = await db.query<{ import_id:string }>(`SELECT import_id FROM price_imports
        WHERE org_id=$1 AND supplier_code=$2 AND state IN ('queued','enqueue_failed')`, [actor.orgId,supplier]);
      const other = active.rows[0]?.import_id;
      throw new InventoryError(other
        ? `Supplier already has an active import (${other}). Check its status before submitting another file.`
        : 'Another import just finished. Try submitting the file again.');
    }
    await db.query(`INSERT INTO price_import_rows (org_id,import_id,row_no,fields,state,error)
      SELECT $1,$2,x.row_no,x.fields,x.state,x.error FROM jsonb_to_recordset($3::jsonb)
      AS x(row_no integer,fields jsonb,state text,error text)`, [actor.orgId,id,JSON.stringify(prepared)]);
  });
  await enqueueImport(env,actor,id);
  return getImport(env,actor,id);
}

export async function getImport(env: Env, actor: TenantContext, id: string) {
  return forTenant(env, actor, async (db) => {
    const { rows: [job] } = await db.query<{ state: string; total: number; applied: number; failed: number }>(`
      SELECT p.state,count(r.row_no)::int AS total,
        count(*) FILTER (WHERE r.state='applied')::int AS applied,count(*) FILTER (WHERE r.state='failed')::int AS failed
      FROM price_imports p JOIN price_import_rows r USING (org_id,import_id)
      WHERE p.org_id=$1 AND p.import_id=$2 GROUP BY p.state`, [actor.orgId,id]);
    if (!job) throw new InventoryError('Price import not found.');
    const { rows: errors } = await db.query<{ row: number; error: string }>(`SELECT row_no AS row,error
      FROM price_import_rows WHERE org_id=$1 AND import_id=$2 AND state='failed' ORDER BY row_no LIMIT 25`, [actor.orgId,id]);
    return { id, ...job, errors };
  });
}

export async function consumeImport(env: Env, input: unknown, deadLetter: boolean) {
  const { envelope, importId, rows } = messageSchema.parse(input);
  for (const number of rows) {
    const applied = await forTenant(env, envelope, async (db) => {
      const { rows: [job] } = await db.query<{ supplier_code: string }>(`SELECT supplier_code FROM price_imports
        WHERE org_id=$1 AND import_id=$2 AND user_id=$3 AND state IN ('queued','enqueue_failed') FOR UPDATE`,
      [envelope.orgId,importId,envelope.userId]);
      if (!job) return false;
      const { rows: [item] } = await db.query<{ fields: string[] }>(`SELECT fields FROM price_import_rows
        WHERE org_id=$1 AND import_id=$2 AND row_no=$3 AND state='pending'`, [envelope.orgId,importId,number]);
      if (!item) return true;

      const actor = await resolveEnvelope(env,envelope);
      if (!actor || !isAdmin(actor)) {
        await db.query(`UPDATE price_imports SET state='stopped' WHERE org_id=$1 AND import_id=$2`, [envelope.orgId,importId]);
        await db.query(`UPDATE price_import_rows SET state='failed',error='Importer is no longer a manager.'
          WHERE org_id=$1 AND import_id=$2 AND state='pending'`, [envelope.orgId,importId]);
        return false;
      }

      const [sku, price] = item.fields.map((field) => field.trim());
      let error = deadLetter ? 'Queue retry limit reached.' : null;
      if (!error && (item.fields.length !== 2 || !sku || sku.length > 48 || !/^\d{1,9}$/.test(price ?? '') || Number(price) > 100000000))
        error = 'Expected a SKU and a whole price in cents.';
      if (!error) {
        const saved = await db.query(`INSERT INTO supplier_catalog (org_id,supplier_code,sku,price_minor)
          SELECT org_id,$2,sku,$4 FROM products WHERE org_id=$1 AND sku=$3
          ON CONFLICT (org_id,supplier_code,sku) DO UPDATE SET price_minor=EXCLUDED.price_minor`,
        [envelope.orgId,job.supplier_code,sku,Number(price)]);
        if (!saved.rowCount) error = 'SKU does not exist in this company.';
      }
      await db.query(`UPDATE price_import_rows SET state=$4,error=$5 WHERE org_id=$1 AND import_id=$2 AND row_no=$3`,
        [envelope.orgId,importId,number,error ? 'failed' : 'applied',error]);
      await db.query(`UPDATE price_imports SET state='complete' WHERE org_id=$1 AND import_id=$2
        AND NOT EXISTS(SELECT 1 FROM price_import_rows WHERE org_id=$1 AND import_id=$2 AND state='pending')`,
      [envelope.orgId,importId]);
      return true;
    });
    if (!applied) break;
  }
}
