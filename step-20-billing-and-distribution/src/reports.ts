import { billingJobAllowed, entitlement, type Entitlement } from './billing';
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { z } from 'zod';
import { traceOperation } from './telemetry';
import { forTenant } from './db';
import { canWriteSales, isAdmin, resolveEnvelope, tenantEnvelope, tenantEnvelopeSchema, type TenantContext, type TenantEnvelope } from './tenant';

export const startReportInput = z.object({ year: z.number().int().min(2000).max(2100) }).strict();
export const reportIdInput = z.object({ reportId: z.uuid() }).strict();
const paramsSchema = z.object({ envelope: tenantEnvelopeSchema, reportId: z.uuid(), year: z.number().int().min(2000).max(2100),
  endYear: z.number().int().min(2000).max(2100).optional(), taskMode: z.boolean().optional(), billingPermit: entitlement.optional() }).strict();
export type ReportParams = z.infer<typeof paramsSchema>;
type Params = ReportParams;
type Approval = { envelope: TenantEnvelope };

async function routeForOrg(bindings: Env, envelope: TenantEnvelope): Promise<TenantContext | null> {
  const route = await bindings.AUTH_DB.prepare('SELECT tier, database_binding FROM tenants WHERE org_id = ?')
    .bind(envelope.orgId).first<{ tier: TenantContext['tier']; database_binding: TenantContext['databaseBinding'] }>();
  return route ? { orgId: envelope.orgId, userId: envelope.userId, role: '', tier: route.tier,
    databaseBinding: route.database_binding } : null;
}

async function refuse(bindings: Env, params: Params, explanation: string) {
  const route = await routeForOrg(bindings, params.envelope);
  if (!route) return;
  await forTenant(bindings, route, (db) => db.query(
    `UPDATE reports SET state = 'refused', phase = 'stopped', reason = $3, updated_at = now()
     WHERE org_id = $1 AND report_id = $2 AND state IN ('running', 'input_required', 'awaiting_approval')`,
    [params.envelope.orgId, params.reportId, explanation]).then(() => undefined));
}

export async function startSalesReport(bindings: Env, ctx: TenantContext, year: number, billingPermit?: Entitlement) {
  return startReport(bindings, ctx, year, year, false, billingPermit);
}

export async function startReport(bindings: Env, ctx: TenantContext, year: number, endYear: number, taskMode: boolean, billingPermit?: Entitlement) {
  if (endYear < year || endYear > year + 2) throw new Error('Choose one to three consecutive years.');
  const reportId = crypto.randomUUID();
  const params: Params = { reportId, year, endYear, taskMode, billingPermit, envelope: tenantEnvelope(ctx) };
  await forTenant(bindings, ctx, (db) => db.query(
    `INSERT INTO reports (org_id, report_id, user_id, report_year, end_year, task_mode, phase, state)
     VALUES ($1, $2, $3, $4, $5, $6, 'queued', 'running')`,
    [ctx.orgId, reportId, ctx.userId, year, endYear, taskMode]).then(() => undefined));
  try {
    await traceOperation('workflow.report.start', () => bindings.SALES_REPORT.create({ id: reportId, params }));
  } catch {
    await refuse(bindings, params, 'Could not start the report Workflow.');
    throw new Error('Could not start the report Workflow. Try again.');
  }
  return { reportId, year, endYear };
}

export async function getSalesReport(bindings: Env, ctx: TenantContext, reportId: string) {
  const report = await forTenant(bindings, ctx, async (db) => {
    const found = await db.query<{ report_year: number; end_year: number; state: string; phase: string; reason: string | null; created_at: Date; updated_at: Date; task_mode: boolean }>(
      `SELECT report_year, end_year, state, phase, reason, created_at, updated_at, task_mode FROM reports
       WHERE org_id = $1 AND report_id = $2 AND user_id = $3`, [ctx.orgId, reportId, ctx.userId]);
    if (!found.rowCount) return null;
    const monthly = await db.query<{ period: string; revenue: string; order_count: number }>(
      `SELECT period::text, revenue::text, order_count FROM report_summaries
       WHERE org_id = $1 AND report_id = $2 AND dimension = 'month' AND $3 = 'published' ORDER BY period`,
      [ctx.orgId, reportId, found.rows[0].state]);
    const products = await db.query<{ entity_id: string; revenue: string }>(
      `SELECT entity_id, sum(revenue)::text AS revenue FROM report_summaries
       WHERE org_id = $1 AND report_id = $2 AND dimension = 'product' AND $3 = 'published'
       GROUP BY entity_id ORDER BY sum(revenue) DESC LIMIT 10`, [ctx.orgId, reportId, found.rows[0].state]);
    const customers = await db.query<{ entity_id: string; revenue: string }>(
      `SELECT entity_id, sum(revenue)::text AS revenue FROM report_summaries
       WHERE org_id = $1 AND report_id = $2 AND dimension = 'customer' AND $3 = 'published'
       GROUP BY entity_id ORDER BY sum(revenue) DESC LIMIT 10`, [ctx.orgId, reportId, found.rows[0].state]);
    return { reportId, year: found.rows[0].report_year, endYear: found.rows[0].end_year,
      createdAt: found.rows[0].created_at, updatedAt: found.rows[0].updated_at, taskMode: found.rows[0].task_mode, state: found.rows[0].state,
      phase: found.rows[0].phase, reason: found.rows[0].reason,
      monthly: monthly.rows, topProducts: products.rows, topCustomers: customers.rows };
  });
  if (!report) return null;
  try {
    const instance = await bindings.SALES_REPORT.get(reportId);
    const status = await instance.status();
    return { ...report, workflowStatus: status.status, workflowError: status.status === 'errored' ? 'The report Workflow failed.' : null };
  } catch {
    return { ...report, workflowStatus: 'unknown', workflowError: null };
  }
}

export async function approveSalesReport(bindings: Env, ctx: TenantContext, reportId: string) {
  if (!isAdmin(ctx)) throw new Error('Only a company admin can approve reports.');
  const report = await forTenant(bindings, ctx, (db) => db.query<{ state: string }>(
    `SELECT state FROM reports WHERE org_id = $1 AND report_id = $2`,
    [ctx.orgId, reportId]).then((result) => result.rows[0]));
  if (!report || report.state !== 'awaiting_approval') throw new Error('Report is not waiting for approval in this company.');
  const instance = await bindings.SALES_REPORT.get(reportId);
  const envelope = tenantEnvelope(ctx);
  const current = await resolveEnvelope(bindings, envelope);
  if (!current || !isAdmin(current)) throw new Error('Only a current company admin can approve reports.');
  await traceOperation('workflow.report.approve', () =>
    instance.sendEvent({ type: 'report-approval', payload: { envelope } satisfies Approval }));
}

async function resolveReportWriter(bindings: Env, envelope: TenantEnvelope): Promise<TenantContext | null> {
  const actor = await resolveEnvelope(bindings, envelope);
  return actor && canWriteSales(actor) ? actor : null;
}

export class SalesReportWorkflow extends WorkflowEntrypoint<Env, Params> {
  async run(event: WorkflowEvent<Params>, step: WorkflowStep) {
    const params = paramsSchema.parse(event.payload);
    return traceOperation('workflow.report.run', () => this.runReport(params, step), {}, params.envelope);
  }

  private async runReport(params: ReportParams, step: WorkflowStep) {
    const totalMonths = ((params.endYear ?? params.year) - params.year + 1) * 12;
    if (!params.billingPermit && params.taskMode && totalMonths > 12) {
      const pending = await step.do('request large report confirmation', async () => {
        const ctx = await resolveReportWriter(this.env, params.envelope);
        if (!ctx) { await refuse(this.env, params, 'Report starter no longer has permission to run reports.'); return false; }
        const changed = await forTenant(this.env, ctx, (db) => db.query(
          `UPDATE reports SET state = 'input_required', phase = 'waiting for confirmation', updated_at = now()
           WHERE org_id = $1 AND report_id = $2 AND state = 'running'`,
          [ctx.orgId, params.reportId]));
        return changed.rowCount === 1;
      });
      if (!pending) return { state: 'refused' };
      let answer: { payload: { confirmed: boolean; envelope: TenantEnvelope } };
      try {
        answer = await step.waitForEvent('wait for large report confirmation',
          { type: 'report-confirmation', timeout: '7 days' });
      } catch {
        await step.do('record confirmation timeout', () => refuse(this.env, params, 'Report confirmation expired.'));
        return { state: 'refused' };
      }
      const confirmed = await step.do('check confirmation authority', async () => {
        const starter = await resolveReportWriter(this.env, params.envelope);
        const responder = tenantEnvelopeSchema.safeParse(answer.payload.envelope);
        if (!starter || !responder.success || responder.data.orgId !== starter.orgId || responder.data.userId !== starter.userId || !answer.payload.confirmed) {
          await refuse(this.env, params, 'Report confirmation was declined or the starter lost access.');
          return false;
        }
        const changed = await forTenant(this.env, starter, (db) => db.query(
          `UPDATE reports SET state = 'running', phase = 'confirmed', updated_at = now()
           WHERE org_id = $1 AND report_id = $2 AND state = 'input_required'`,
          [starter.orgId, params.reportId]));
        return changed.rowCount === 1;
      });
      if (!confirmed) return { state: 'refused' };
    }
    for (let index = 0; index < totalMonths; index++) {
      const year = params.year + Math.floor(index / 12);
      const month = index % 12 + 1;
      const period = `${year}-${String(month).padStart(2, '0')}-01`;
      const next = month === 12 ? `${year + 1}-01-01` :
        `${year}-${String(month + 1).padStart(2, '0')}-01`;
      const allowed = await step.do(`read month ${index + 1}`, async () => {
        const ctx = await resolveReportWriter(this.env, params.envelope);
        if (!ctx) { await refuse(this.env, params, 'Report stopped because its starter no longer has permission to run reports.'); return false; }
        if (!await billingJobAllowed(this.env, ctx, params.billingPermit)) {
          await refuse(this.env, params, 'Company plan changed after this report was queued.');
          return false;
        }
        return forTenant(this.env, ctx, async (db) => {
          const active = await db.query(`SELECT 1 FROM reports WHERE org_id = $1 AND report_id = $2 AND state = 'running' FOR UPDATE`,
            [ctx.orgId, params.reportId]);
          if (!active.rowCount) return false;
          const base = [ctx.orgId, params.reportId, period, next];
          await db.query(`INSERT INTO report_summaries (org_id, report_id, period, dimension, entity_id, revenue, order_count)
            SELECT $1, $2, $3::date, 'month', '', COALESCE(sum(i.quantity * i.unit_price), 0),
              count(DISTINCT o.order_id)::integer
            FROM orders o JOIN order_items i USING (org_id, order_id)
            WHERE o.org_id = $1 AND o.ordered_at >= $3::date AND o.ordered_at < $4::date
            ON CONFLICT (org_id, report_id, period, dimension, entity_id)
            DO UPDATE SET revenue = EXCLUDED.revenue, order_count = EXCLUDED.order_count`, base);
          for (const [dimension, entity] of [['product', 'i.product_id'], ['customer', 'o.customer_id']] as const) {
            await db.query(`INSERT INTO report_summaries (org_id, report_id, period, dimension, entity_id, revenue, order_count)
              SELECT $1, $2, $3::date, $5, ${entity}, sum(i.quantity * i.unit_price),
                count(DISTINCT o.order_id)::integer
              FROM orders o JOIN order_items i USING (org_id, order_id)
              WHERE o.org_id = $1 AND o.ordered_at >= $3::date AND o.ordered_at < $4::date
              GROUP BY ${entity}
              ON CONFLICT (org_id, report_id, period, dimension, entity_id)
              DO UPDATE SET revenue = EXCLUDED.revenue, order_count = EXCLUDED.order_count`,
            [...base, dimension]);
          }
          await db.query(`UPDATE reports SET phase = $3, updated_at = now() WHERE org_id = $1 AND report_id = $2 AND state = 'running'`,
            [ctx.orgId, params.reportId, `month ${index + 1}/${totalMonths}`]);
          return true;
        });
      });
      if (!allowed) return { state: 'refused' };
      if (index + 1 < totalMonths) await step.sleep(`pace after month ${index + 1}`, '1 second');
    }
    if (params.taskMode) return step.do('publish task report', async () => {
      const ctx = await resolveReportWriter(this.env, params.envelope);
      if (!ctx) { await refuse(this.env, params, 'Report starter lost access before publication.'); return { state: 'refused' }; }
      if (!await billingJobAllowed(this.env, ctx, params.billingPermit)) {
        await refuse(this.env, params, 'Company plan changed before publication.');
        return { state: 'refused' };
      }
      const saved = await forTenant(this.env, ctx, (db) => db.query(
        `UPDATE reports SET state = 'published', phase = 'published', published_at = now(), updated_at = now()
         WHERE org_id = $1 AND report_id = $2 AND state = 'running'`, [ctx.orgId, params.reportId]));
      return saved.rowCount === 1 ? { state: 'published', reportId: params.reportId } : { state: 'refused' };
    });
    const ready = await step.do('prepare approval', async () => {
      const ctx = await resolveReportWriter(this.env, params.envelope);
      if (!ctx) { await refuse(this.env, params, 'Report starter lost permission before approval.'); return false; }
      await forTenant(this.env, ctx, (db) => db.query(
        `UPDATE reports SET state = 'awaiting_approval', phase = 'waiting for manager'
         WHERE org_id = $1 AND report_id = $2 AND state = 'running'`,
        [ctx.orgId, params.reportId]).then(() => undefined));
      return true;
    });
    if (!ready) return { state: 'refused' };
    let approval: { payload: Approval };
    try {
      approval = await step.waitForEvent<Approval>('wait for manager approval',
        { type: 'report-approval', timeout: '7 days' });
    } catch {
      await step.do('record approval timeout', () => refuse(this.env, params, 'No manager approved within seven days.'));
      return { state: 'refused' };
    }
    return step.do('publish report', async () => {
      const approver = tenantEnvelopeSchema.safeParse(approval.payload.envelope);
      const starter = await resolveReportWriter(this.env, params.envelope);
      const currentApprover = approver.success ? await resolveEnvelope(this.env, approver.data) : null;
      if (!starter || !currentApprover || currentApprover.orgId !== params.envelope.orgId || !isAdmin(currentApprover)) {
        await refuse(this.env, params, 'Report refused: starter or approver no longer has the required role.');
        return { state: 'refused' };
      }
      if (!await billingJobAllowed(this.env, starter, params.billingPermit)) {
        await refuse(this.env, params, 'Company plan changed before publication.');
        return { state: 'refused' };
      }
      await forTenant(this.env, starter, (db) => db.query(
        `UPDATE reports SET state = 'published', phase = 'published', published_at = now()
         WHERE org_id = $1 AND report_id = $2 AND state = 'awaiting_approval'`,
        [starter.orgId, params.reportId]).then(() => undefined));
      return { state: 'published', reportId: params.reportId };
    });
  }
}
