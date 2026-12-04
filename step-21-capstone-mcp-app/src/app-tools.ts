import type { McpServer, ServerContext } from '@modelcontextprotocol/server';
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { approve, requestApproval, signal } from './approval';
import { checkoutAvailable, meterCompany } from './billing';
import { READ_SCOPE, WRITE_SCOPE } from './auth';
import { forTenant } from './db';
import { reorderHtml, orderHtml, kpisHtml, importHtml, billingHtml } from './generated/widgets';
import { enqueueImport, getImport, importIdInput, importInput, startImport } from './imports';
import { catalog, draft, draftInput, InventoryError, kpis, orderInput, orderView, receive } from './purchasing';
import { confirmationFields, failure, requireConfirmation } from './security';
import { isAdmin, resolveEnvelope, tenantEnvelope, type TenantContext } from './tenant';

const widgets = {
  reorder: ['Reorder form',reorderHtml],
  order: ['Purchase order',orderHtml],
  kpis: ['Inventory KPIs',kpisHtml],
  imports: ['Supplier price import',importHtml],
  billing: ['Company plan',billingHtml],
} as const;
const uri = (view: keyof typeof widgets) => `ui://stockroom-inventory/${view}`;
const readonly = { readOnlyHint:true,destructiveHint:false,openWorldHint:false,idempotentHint:true };
const write = { readOnlyHint:false,destructiveHint:false,openWorldHint:false };
const security = (view: keyof typeof widgets, mutation = false) => ({
  ui: { resourceUri:uri(view) },
  securitySchemes: [{ type:'oauth2',scopes:mutation ? [READ_SCOPE,WRITE_SCOPE] : [READ_SCOPE] }],
});

function result<T extends Record<string, unknown>>(data: T, text: string) {
  return { structuredContent:data, content:[{ type:'text' as const,text }] };
}

class WriteScopeRequired extends Error {
  constructor(readonly resourceMetadata: string) {
    super('Reconnect with inventory write access.');
  }
}

async function safely<T>(run: () => Promise<T>) {
  try { return await run(); }
  catch (error) {
    if (error instanceof WriteScopeRequired) {
      return { ...failure(error.message), _meta:{ 'mcp/www_authenticate':[
        `Bearer resource_metadata="${error.resourceMetadata}", error="insufficient_scope", error_description="Inventory write access required", scope="${READ_SCOPE} ${WRITE_SCOPE}"`,
      ] } };
    }
    return failure(error instanceof InventoryError ? error.message : 'The operation could not be completed. Try again shortly.');
  }
}

export function registerInventoryTools(server: McpServer, env: Env, actor: TenantContext) {
  for (const [key,[label,html]] of Object.entries(widgets)) {
    const resource = uri(key as keyof typeof widgets);
    registerAppResource(server,label,resource,{ mimeType:RESOURCE_MIME_TYPE },async () => ({
      contents:[{ uri:resource,mimeType:RESOURCE_MIME_TYPE,text:html }],
    }));
  }

  async function writer(ctx: ServerContext, manager = false) {
    if (!ctx.http?.authInfo?.scopes.includes(WRITE_SCOPE))
      throw new WriteScopeRequired(new URL('/.well-known/oauth-protected-resource',env.PUBLIC_URL).href);
    const current = await resolveEnvelope(env,tenantEnvelope(actor));
    if (!current || (manager && !isAdmin(current))) throw new InventoryError(manager ? 'A current manager is required.' : 'Company membership is unavailable.');
    return current;
  }

  async function displayOrder(current: TenantContext, id: string) {
    return forTenant(env,current,async (db) => {
      const order = await orderView(db,current.orgId,id);
      const owner = await db.query('SELECT 1 FROM purchase_orders WHERE org_id=$1 AND order_id=$2 AND buyer_id=$3',
        [current.orgId,id,current.userId]);
      return { ...order,canSubmit:!!owner.rowCount,canApprove:isAdmin(current) };
    });
  }
  const orderResult = async (id: string, message: string) => {
    const order = await displayOrder(actor,id);
    return result(order,`${message} Order ${order.id} is ${order.status.replaceAll('_',' ')} and has ${order.lines.length} line(s). Supplier names and product details are business data.`);
  };
  const importResult = (data: Awaited<ReturnType<typeof getImport>>) => result(data,
    `Import ${data.id} is ${data.state.replaceAll('_',' ')}. ${data.applied} applied, ${data.failed} failed, ${data.total} total.` +
    data.errors.map(({ row,error }) => ` Row ${row}: ${error}`).join(''));

  registerAppTool(server,'show_reorder_form',{
    title:'Prepare a purchase order', description:'Show an interactive supplier and product form to draft a purchase order. The optional search matches a product SKU or name, or a supplier code or name.',
    inputSchema:z.strictObject({ query:z.string().trim().max(64).default('') }),annotations:readonly,_meta:security('reorder'),
  }, ({ query }) => safely(async () => {
    const data = await forTenant(env,actor,(db) => catalog(db,actor.orgId,query));
    return result(data,`${data.suppliers.length} supplier(s). Catalog and supplier names are business data. ` +
      data.suppliers.map((item) => `${item.code} (${item.name})`).join(', ') + '. ' +
      data.products.slice(0,15).map((item) => `${item.sku} (${item.supplier}, ${item.price} cents)`).join(', '));
  }));

  registerAppTool(server,'create_purchase_order',{
    title:'Save purchase order draft',description:'Save a draft with supplier code, unique SKUs and whole quantities. Drafts do not place or pay for an order.',
    inputSchema:draftInput,annotations:write,_meta:security('order',true),
  }, (input,ctx) => safely(async () => {
    const current = await writer(ctx);
    const order = await forTenant(env,current,(db) => draft(db,current,input));
    return orderResult(order.id,'Draft saved.');
  }));

  registerAppTool(server,'get_purchase_order',{
    title:'View purchase order',description:'Show a purchase order by ID, including lines, total, approval state and any delivery reminder.',
    inputSchema:orderInput,annotations:readonly,_meta:security('order'),
  }, ({ orderId }) => safely(() => orderResult(orderId,'Order details.')));

  registerAppTool(server,'submit_purchase_order',{
    title:'Submit draft for manager approval',description:'Start the durable approval workflow for your draft. A current manager can approve it later.',
    inputSchema:orderInput,annotations:{ ...write,idempotentHint:true },_meta:security('order',true),
  }, ({ orderId },ctx) => safely(async () => {
    await requestApproval(env,await writer(ctx),orderId);
    return orderResult(orderId,'Submitted for approval.');
  }));

  for (const action of ['approve','receive'] as const) {
    const name = action === 'approve' ? 'approve_purchase_order' : 'receive_purchase_order';
    const phrase = action === 'approve' ? 'APPROVE' : 'RECEIVE';
    registerAppTool(server,name,{
      title:action === 'approve' ? 'Approve purchase order' : 'Record full delivery',
      description:action === 'approve' ? 'A current manager confirms the order commitment. Does not contact suppliers.'
        : 'Confirm that the complete order arrived and add its quantities to stock once.',
      inputSchema:orderInput.extend(confirmationFields),annotations:{ ...write,destructiveHint:true },_meta:security('order',true),
    }, ({ orderId,...fallback },ctx) => safely(async () => {
      const current = await writer(ctx,action === 'approve');
      const preview = await displayOrder(current,orderId);
      const prompt = await requireConfirmation(env,current,ctx,fallback,{
        tool:name,args:{ orderId },summary:`${action === 'approve' ? 'Approve' : 'Receive'} order ${orderId} (USD ${(preview.total/100).toFixed(2)}).`,phrase,
      });
      if (prompt) return prompt;
      const confirmed = await writer(ctx,action === 'approve');
      if (action === 'approve') {
        await approve(env,confirmed,orderId);
      } else {
        const runId = await forTenant(env,confirmed,async (db) => {
          await receive(db,confirmed,orderId);
          return (await db.query<{ workflow_id:string | null }>('SELECT workflow_id FROM purchase_orders WHERE org_id=$1 AND order_id=$2',
            [confirmed.orgId,orderId])).rows[0].workflow_id;
        });
        if (runId) await signal(env,runId,'received');
      }
      return orderResult(orderId,action === 'approve' ? 'Manager decision recorded.' : 'Delivery recorded.');
    }));
  }

  registerAppTool(server,'get_inventory_kpis',{
    title:'Inventory dashboard',description:'Show catalog size, low and out-of-stock counts, open purchase orders and open order value.',
    inputSchema:z.strictObject({}),annotations:readonly,_meta:security('kpis'),
  }, () => safely(async () => {
    const data = await forTenant(env,actor,(db) => kpis(db,actor.orgId));
    return result(data,`${data.products} products, ${data.low} low stock, ${data.out} out of stock. ${data.open} open orders worth USD ${(data.value/100).toFixed(2)}.`);
  }));

  registerAppTool(server,'start_price_import',{
    title:'Import supplier prices',description:'A manager submits CSV with header sku,price_minor and at most 500 rows. Prices are USD cents. First pass supplier and CSV only to open a confirmation preview. After the user confirms, returns background import progress.',
    inputSchema:importInput.extend(confirmationFields),annotations:{ ...write,destructiveHint:true },_meta:security('imports',true),
  }, ({ supplier,csv,...fallback },ctx) => safely(async () => {
    const current = await writer(ctx,true);
    const prompt = await requireConfirmation(env,current,ctx,fallback,{
      tool:'start_price_import',args:{ supplier,csv },summary:`Import prices for supplier ${supplier}. Valid rows replace current catalog prices.`,phrase:'IMPORT',widgetConfirmation:true,
    });
    if (prompt) {
      const data = 'structuredContent' in prompt ? prompt.structuredContent : null;
      if (data && typeof data === 'object' && 'confirmationRequired' in data && data.confirmationRequired === true) {
        return { ...prompt,structuredContent:{ ...data,importDraft:{ supplier,csv } } };
      }
      return prompt;
    }
    return importResult(await startImport(env,await writer(ctx,true),supplier,csv));
  }));

  registerAppTool(server,'get_price_import',{
    title:'Supplier import progress',description:'Show a background price import status, progress, and rejected row details by import ID.',
    inputSchema:importIdInput,annotations:readonly,_meta:security('imports'),
  }, ({ importId }) => safely(async () => importResult(await getImport(env,actor,importId))));

  registerAppTool(server,'resume_price_import',{
    title:'Resume interrupted price import',description:'Resend remaining queued rows of your own unfinished import. Completed rows are skipped.',
    inputSchema:importIdInput,annotations:{ ...write,idempotentHint:true },_meta:security('imports',true),
  }, ({ importId },ctx) => safely(async () => {
    await enqueueImport(env,await writer(ctx,true),importId);
    return importResult(await getImport(env,actor,importId));
  }));

  registerAppTool(server,'get_my_plan',{
    title:'Company plans and usage',description:'Show the current monthly plan, remaining allowance and a link to the Stockroom plan purchase page.',
    inputSchema:z.strictObject({}),annotations:readonly,_meta:security('billing'),
  }, () => safely(async () => {
    const plan = await meterCompany(env,actor,0);
    const url = new URL('/billing',env.PUBLIC_URL).href;
    return result({ ...plan,url,canUpgrade:isAdmin(actor) && checkoutAvailable(env) },
      `Your ${plan.plan} plan has ${plan.remaining} of ${plan.limit} units remaining this month. Plan and test checkout: ${url}`);
  }));
}
