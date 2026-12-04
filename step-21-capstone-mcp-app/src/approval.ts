import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { forTenant } from './db';
import { InventoryError, orderView } from './purchasing';
import { isAdmin, resolveEnvelope, tenantEnvelope, type TenantContext, type TenantEnvelope } from './tenant';

export type ApprovalRun = { envelope: TenantEnvelope; orderId: string; runId: string };

export async function requestApproval(env: Env, actor: TenantContext, orderId: string) {
  const runId = await forTenant(env, actor, async (db) => {
    const { rows: [row] } = await db.query<{ workflow_id: string }>(`
      UPDATE purchase_orders SET status='approval_pending',workflow_id=coalesce(workflow_id,$4),
        approval_due_at=coalesce(approval_due_at,now()+interval '2 days')
      WHERE org_id=$1 AND order_id=$2 AND buyer_id=$3 AND status IN ('draft','approval_pending')
      RETURNING workflow_id`, [actor.orgId,orderId,actor.userId,crypto.randomUUID()]);
    if (!row) throw new InventoryError('Only the buyer can submit their draft for approval.');
    return row.workflow_id;
  });
  try {
    await env.ORDER_APPROVAL.create({ id: runId, params: { envelope: tenantEnvelope(actor),orderId,runId } });
  } catch (error) {
    // A retry can find an instance if the first create succeeded before its response was lost.
    try { await (await env.ORDER_APPROVAL.get(runId)).status(); } catch { throw error; }
  }
  return forTenant(env, actor, (db) => orderView(db, actor.orgId, orderId));
}

export async function approve(env: Env, actor: TenantContext, orderId: string) {
  const current = await resolveEnvelope(env, tenantEnvelope(actor));
  if (!current || !isAdmin(current)) throw new InventoryError('Manager approval is required.');
  const runId = await forTenant(env, current, async (db) => {
    const { rows: [row] } = await db.query<{ workflow_id: string }>(`
      UPDATE purchase_orders SET approver_id=$3 WHERE org_id=$1 AND order_id=$2 AND status='approval_pending'
        AND approval_due_at > now()
      RETURNING workflow_id`, [actor.orgId,orderId,actor.userId]);
    if (!row) throw new InventoryError('Only orders waiting for approval can be approved.');
    return row.workflow_id;
  });
  // The persisted decision is authoritative. The event wakes the workflow early.
  await signal(env,runId,'approved');
  return forTenant(env, actor, (db) => orderView(db, actor.orgId, orderId));
}

export async function signal(env: Env, id: string, type: 'approved' | 'received') {
  try { await (await env.ORDER_APPROVAL.get(id)).sendEvent({ type, payload: {} }); }
  catch { console.info({ event: 'inventory.workflow.signal_deferred', workflowId: id, type }); }
}

export async function transitionApproval(env: Env, { envelope, orderId, runId }: ApprovalRun, expired: boolean) {
  return forTenant(env, envelope, async (db) => {
    const { rows: [order] } = await db.query<{ status: string; approver_id: string | null; buyer_id: string }>(`
      SELECT status,approver_id,buyer_id FROM purchase_orders
      WHERE org_id=$1 AND order_id=$2 AND workflow_id=$3 FOR UPDATE`, [envelope.orgId,orderId,runId]);
    if (!order || order.buyer_id !== envelope.userId) return 'stopped';
    if (order.status !== 'approval_pending') return order.status;
    const buyer = await resolveEnvelope(env,envelope);
    let status = buyer ? 'approval_pending' : 'stopped';
    if (buyer && order.approver_id) {
      const manager = await resolveEnvelope(env,{ ...envelope,userId:order.approver_id });
      status = manager && isAdmin(manager) ? 'approved' : 'stopped';
    } else if (buyer && expired) status = 'expired';
    if (status !== order.status) await db.query(`UPDATE purchase_orders SET status=$3,
      delivery_due_at=CASE WHEN $3='approved' THEN now()+interval '7 days' ELSE delivery_due_at END
      WHERE org_id=$1 AND order_id=$2`, [envelope.orgId,orderId,status]);
    return status;
  });
}

export async function recordReminder(env: Env, { envelope, orderId, runId }: ApprovalRun) {
  return forTenant(env, envelope, async (db) => {
    const { rows: [order] } = await db.query<{ approver_id: string; buyer_id: string }>(`SELECT approver_id,buyer_id
      FROM purchase_orders WHERE org_id=$1 AND order_id=$2 AND workflow_id=$3
        AND status='approved' AND delivery_due_at <= now() FOR UPDATE`,
    [envelope.orgId,orderId,runId]);
    if (!order || order.buyer_id !== envelope.userId) return;
    const buyer = await resolveEnvelope(env,envelope);
    const manager = await resolveEnvelope(env,{ ...envelope, userId: order.approver_id });
    if (buyer && manager && isAdmin(manager)) {
      await db.query(`UPDATE purchase_orders SET reminder_at=coalesce(reminder_at,now())
        WHERE org_id=$1 AND order_id=$2`, [envelope.orgId,orderId]);
    } else {
      // The supplier may already expect delivery. Keep the order receivable and record the suppressed action.
      console.info({ event:'inventory.reminder.suppressed',company:`org:${envelope.orgId}:audit`,requestId:envelope.requestId });
    }
  });
}

export class OrderApprovalWorkflow extends WorkflowEntrypoint<Env, ApprovalRun> {
  async run(event: WorkflowEvent<ApprovalRun>, step: WorkflowStep) {
    const run = event.payload;
    let state = await step.do('read current approval', () => transitionApproval(this.env,run,false));
    if (state === 'approval_pending') {
      try { await step.waitForEvent('wait for manager', { type: 'approved', timeout: '2 days' }); }
      catch { /* The database is checked even if signaling failed or the deadline passed. */ }
      state = await step.do('apply manager decision', () => transitionApproval(this.env,run,true));
    }
    if (state !== 'approved') return { state };
    try { await step.waitForEvent('wait for receipt', { type:'received',timeout:'7 days' }); }
    catch { /* On timeout the reminder step reads the current order state. */ }
    await step.do('record outstanding delivery reminder', () => recordReminder(this.env,run));
    return { state:'delivery-reviewed' };
  }
}
