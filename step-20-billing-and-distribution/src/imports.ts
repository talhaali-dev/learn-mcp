import { billingJobAllowed, entitlement, type Entitlement } from './billing';
import { z } from 'zod';
import { traceOperation } from './telemetry';
import { forTenant } from './db';
import { createOrder } from './orders';
import { canWriteSales, resolveEnvelope, tenantEnvelope, tenantEnvelopeSchema, type TenantContext, type TenantEnvelope } from './tenant';

export const importInput = z.object({ csv: z.string().min(30).max(64_000) }).strict();
export const importStatusInput = z.object({ importId: z.uuid() }).strict();

const rowSchema = z.object({
  customerId: z.string().min(1).max(100),
  orderedAt: z.iso.date(),
  productId: z.string().min(1).max(100),
  quantity: z.number().int().min(1).max(10_000),
}).strict();
const messageSchema = z.object({
  envelope: tenantEnvelopeSchema,
  importId: z.uuid(),
  billingPermit: entitlement.optional(),
  rows: z.array(z.object({ rowNo: z.number().int().positive(), fields: z.array(z.string()) }).strict()).min(1).max(50),
}).strict();
export type ImportMessage = z.infer<typeof messageSchema>;

// CSV quoting is parsed here so commas and doubled quotes inside fields are safe.
export function parseCsv(csv: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const char = csv[i];
    if (char === '"') {
      if (quoted && csv[i + 1] === '"') { field += '"'; i++; }
      else if (!quoted && !field) quoted = true;
      else if (quoted) quoted = false;
      else throw new Error('Invalid CSV quoting.');
    } else if (char === ',' && !quoted) {
      record.push(field); field = '';
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && csv[i + 1] === '\n') i++;
      record.push(field); field = '';
      if (record.some((value) => value.trim())) records.push(record);
      record = [];
    } else field += char;
  }
  if (quoted) throw new Error('Unclosed quoted CSV field.');
  record.push(field);
  if (record.some((value) => value.trim())) records.push(record);
  if (records.length < 2 || records.length > 1001) throw new Error('Supply a header and 1 to 1,000 data rows.');
  if (records[0].map((value) => value.trim().toLowerCase()).join(',') !== 'customer_id,ordered_at,product_id,quantity')
    throw new Error('CSV header must be customer_id,ordered_at,product_id,quantity.');
  return records.slice(1);
}

export function batchesForImport(ctx: TenantContext, importId: string, rows: string[][], billingPermit?: Entitlement): ImportMessage[] {
  const envelope = tenantEnvelope(ctx);
  const batches: ImportMessage[] = [];
  for (let start = 0; start < rows.length; start += 50) {
    batches.push({ envelope, importId, billingPermit, rows: rows.slice(start, start + 50).map((fields, index) =>
      ({ rowNo: start + index + 1, fields })) });
  }
  return batches;
}

export async function startImport(bindings: Env, ctx: TenantContext, csv: string, billingPermit?: Entitlement) {
  if (!canWriteSales(ctx)) throw new Error('This company role cannot import orders.');
  const rows = parseCsv(csv);
  const importId = crypto.randomUUID();
  await forTenant(bindings, ctx, (db) => db.query(
    `INSERT INTO imports (org_id, import_id, user_id, total_rows, state)
     VALUES ($1, $2, $3, $4, 'running')`, [ctx.orgId, importId, ctx.userId, rows.length]).then(() => undefined));
  try {
    const batches = batchesForImport(ctx, importId, rows, billingPermit);
    await traceOperation('queue.import.send', () => bindings.ORDER_IMPORTS.sendBatch(batches.map((body) => ({ body }))),
      { 'messaging.batch.message_count': batches.length });
  } catch {
    // Some messages may already have reached the queue; consumers check the state.
    await forTenant(bindings, ctx, (db) => db.query(
      `UPDATE imports SET state = 'enqueue_failed', reason = 'Could not enqueue every batch; retry the whole import.'
       WHERE org_id = $1 AND import_id = $2`, [ctx.orgId, importId]).then(() => undefined));
    throw new Error('Could not enqueue every batch. Start a new import.');
  }
  return { importId, totalRows: rows.length, batchCount: Math.ceil(rows.length / 50) };
}

export async function importStatus(bindings: Env, ctx: TenantContext, importId: string) {
  return forTenant(bindings, ctx, async (db) => {
    const found = await db.query<{ state: string; reason: string | null; total_rows: number; done: number; failed: number }>(
      `SELECT i.state, i.reason, i.total_rows,
        count(r.row_no) FILTER (WHERE r.state = 'done')::integer AS done,
        count(r.row_no) FILTER (WHERE r.state = 'failed')::integer AS failed
       FROM imports i LEFT JOIN import_rows r USING (org_id, import_id)
       WHERE i.org_id = $1 AND i.import_id = $2 AND i.user_id = $3
       GROUP BY i.org_id, i.import_id`, [ctx.orgId, importId, ctx.userId]);
    if (!found.rowCount) return null;
    const failures = await db.query<{ row_no: number; reason: string }>(
      `SELECT row_no, reason FROM import_rows WHERE org_id = $1 AND import_id = $2
       AND state = 'failed' ORDER BY row_no LIMIT 20`, [ctx.orgId, importId]);
    return { importId, state: found.rows[0].state, reason: found.rows[0].reason,
      totalRows: found.rows[0].total_rows, done: found.rows[0].done, failed: found.rows[0].failed,
      failures: failures.rows, moreFailures: found.rows[0].failed > failures.rows.length };
  });
}

function parseOrder(fields: string[]) {
  if (fields.length !== 4) throw new Error('Expected four CSV columns.');
  const quantity = Number(fields[3]);
  return rowSchema.parse({ customerId: fields[0].trim(), orderedAt: fields[1].trim(),
    productId: fields[2].trim(), quantity });
}

function reason(error: unknown): string {
  if (error instanceof z.ZodError) return error.issues.map((issue) => issue.path.join('.') + ': ' + issue.message).join('; ').slice(0, 300);
  if (error instanceof Error && error.message === 'Customer or product was not found.') return error.message;
  return 'Invalid order row.';
}

async function refuseImport(bindings: Env, ctx: TenantContext, importId: string, explanation: string) {
  await forTenant(bindings, ctx, (db) => db.query(
    `UPDATE imports SET state = 'refused', reason = $3 WHERE org_id = $1 AND import_id = $2 AND user_id = $4 AND state = 'running'`,
    [ctx.orgId, importId, explanation, ctx.userId]).then(() => undefined));
}

export async function consumeImport(bindings: Env, body: unknown, deadLetter = false): Promise<void> {
  const message = messageSchema.parse(body);
  const ctx = await resolveEnvelope(bindings, message.envelope as TenantEnvelope);
  if (!ctx) {
    // Membership may have been removed. Resolve the database route from the company
    // and a still-current member; if none exists, the message is safely discarded.
    const route = await bindings.AUTH_DB.prepare(
      'SELECT tier, database_binding FROM tenants WHERE org_id = ?',
    ).bind(message.envelope.orgId).first<{ tier: TenantContext['tier']; database_binding: TenantContext['databaseBinding'] }>();
    if (route) await refuseImport(bindings, {
      orgId: message.envelope.orgId, userId: message.envelope.userId, role: '',
      tier: route.tier, databaseBinding: route.database_binding,
    }, message.importId, 'Import stopped because the initiating user is no longer a company member.');
    return;
  }
  if (!canWriteSales(ctx)) {
    await refuseImport(bindings, ctx, message.importId, 'Importer no longer has a role that may import orders.');
    return;
  }
  if (deadLetter) {
    await forTenant(bindings, ctx, async (db) => {
      const owner = await db.query<{ user_id: string; state: string }>(
        'SELECT user_id, state FROM imports WHERE org_id = $1 AND import_id = $2 FOR UPDATE',
        [ctx.orgId, message.importId]);
      if (!owner.rowCount || owner.rows[0].user_id !== ctx.userId || owner.rows[0].state !== 'running') return;
      for (const row of message.rows) {
        const current = await resolveEnvelope(bindings, message.envelope);
        if (!current || !canWriteSales(current)) {
          await db.query(`UPDATE imports SET state = 'refused', reason = 'Importer was removed or no longer has an importer role.'
            WHERE org_id = $1 AND import_id = $2`, [ctx.orgId, message.importId]);
          return;
        }
        await db.query(
        `INSERT INTO import_rows (org_id, import_id, row_no, state, reason)
         VALUES ($1, $2, $3, 'failed', 'Queue retries exhausted.')
         ON CONFLICT DO NOTHING`, [ctx.orgId, message.importId, row.rowNo]);
      }
      await db.query(`UPDATE imports SET state = 'finished' WHERE org_id = $1 AND import_id = $2
        AND state = 'running' AND total_rows = (SELECT count(*) FROM import_rows WHERE org_id = $1 AND import_id = $2)`,
      [ctx.orgId, message.importId]);
    });
    return;
  }
  await forTenant(bindings, ctx, async (db) => {
    const found = await db.query<{ user_id: string; state: string }>(
      'SELECT user_id, state FROM imports WHERE org_id = $1 AND import_id = $2 FOR UPDATE',
      [ctx.orgId, message.importId]);
    if (!found.rowCount || found.rows[0].user_id !== ctx.userId || found.rows[0].state !== 'running') return;
    for (const row of message.rows) {
      // A transaction lock serializes retries, and a recorded row is never applied twice.
      const existing = await db.query('SELECT 1 FROM import_rows WHERE org_id = $1 AND import_id = $2 AND row_no = $3',
        [ctx.orgId, message.importId, row.rowNo]);
      if (existing.rowCount) continue;
      const current = await resolveEnvelope(bindings, message.envelope as TenantEnvelope);
      if (!current || !canWriteSales(current)) {
        await db.query(`UPDATE imports SET state = 'refused', reason = 'Importer was removed or their role changed.'
          WHERE org_id = $1 AND import_id = $2`, [ctx.orgId, message.importId]);
        return;
      }
      if (!await billingJobAllowed(bindings, current, message.billingPermit)) {
        await db.query(`UPDATE imports SET state = 'refused', reason = 'Company plan changed after this import was queued.'
          WHERE org_id = $1 AND import_id = $2`, [ctx.orgId, message.importId]);
        return;
      }
      await db.query('SAVEPOINT import_row');
      try {
        const input = parseOrder(row.fields);
        const product = await db.query('SELECT 1 FROM products WHERE org_id = $1 AND product_id = $2',
          [ctx.orgId, input.productId]);
        if (!product.rowCount) throw new Error('Customer or product was not found.');
        await createOrder(db, ctx.orgId, { customerId: input.customerId, orderedAt: input.orderedAt,
          items: [{ productId: input.productId, quantity: input.quantity }] }, `IMP-${message.importId}-${row.rowNo}`);
        await db.query(`INSERT INTO import_rows (org_id, import_id, row_no, state) VALUES ($1, $2, $3, 'done')`,
          [ctx.orgId, message.importId, row.rowNo]);
        await db.query('RELEASE SAVEPOINT import_row');
      } catch (error) {
        await db.query('ROLLBACK TO SAVEPOINT import_row');
        await db.query('RELEASE SAVEPOINT import_row');
        if (!(error instanceof z.ZodError) && !(error instanceof Error && error.message === 'Customer or product was not found.')) throw error;
        await db.query(`INSERT INTO import_rows (org_id, import_id, row_no, state, reason) VALUES ($1, $2, $3, 'failed', $4)`,
          [ctx.orgId, message.importId, row.rowNo, reason(error)]);
      }
    }
    await db.query(`UPDATE imports SET state = 'finished' WHERE org_id = $1 AND import_id = $2
      AND state = 'running' AND total_rows = (SELECT count(*) FROM import_rows WHERE org_id = $1 AND import_id = $2)`,
    [ctx.orgId, message.importId]);
  });
}
