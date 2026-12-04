import { inputRequired, type McpServer, type ServerContext } from '@modelcontextprotocol/server';
import { registerAppTool, registerAppResource, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { beginCheckout, BillingInputError, checkoutAvailable, checkoutRoleMessage, meterCompany, paidPlan, quotaMessage } from './billing';
import { billingHtml } from './generated/widgets';
import { confirmationCodec, failure, requestCapabilities, requireConfirmation } from './security';
import { toolOAuthMetadata } from './security-http';
import { isAdmin, type TenantContext } from './tenant';

export function registerBilling(server: McpServer, env: Env, actor: TenantContext) {
  const uri = 'ui://stockroom/billing';
  registerAppResource(server, 'Company plan and usage', uri, { mimeType: RESOURCE_MIME_TYPE }, async () => ({
    contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text: billingHtml }],
  }));
  registerAppTool(server, 'get_my_plan', {
    title: 'Company plan and usage',
    description: 'Show the signed-in company’s plan, remaining monthly usage and upgrade options. Available after the monthly limit is reached.',
    inputSchema: z.strictObject({}),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    _meta: { ...toolOAuthMetadata('get_my_plan'), ui: { resourceUri: uri } },
  }, async () => {
    try {
      const status = await meterCompany(env, actor, 0);
      return { content: [{ type: 'text', text: `The ${status.plan} plan has used ${status.used} of ${status.limit} units for ${status.month} UTC. Company owners and admins can call begin_plan_upgrade.` }],
        structuredContent: { ...status, canUpgrade: isAdmin(actor) && checkoutAvailable(env) } };
    } catch { return failure('Could not check the company plan. Try again shortly.'); }
  });

  registerAppTool(server, 'get_billing_link', {
    title: 'Get the Stripe link for the billing widget',
    description: 'Open the payment provider from an explicit click in the Stockroom billing widget.',
    inputSchema: z.strictObject({ plan: paidPlan }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true, idempotentHint: false },
    _meta: { ...toolOAuthMetadata('get_billing_link'), ui: { visibility: ['app'] } },
  }, async ({ plan }) => {
    try {
      const url = await beginCheckout(env, actor, plan);
      return { content: [{ type: 'text', text: 'Stripe test billing is ready.' }], structuredContent: { url } };
    } catch (error) {
      return billingFailure(error);
    }
  });
  registerAppTool(server, 'begin_plan_upgrade', {
    title: 'Open Stripe plan management',
    description: 'When a company owner or admin explicitly asks to upgrade, return a link to Stripe test Checkout for Pro or Team or to the existing customer’s billing portal. Never ask for card details. The plan changes only after a Stripe webhook.',
    inputSchema: z.strictObject({
      plan: paidPlan,
      delivery: z.enum(['link', 'url_prompt']).optional().describe('Use the default link for chat upgrades. Request url_prompt only when the caller explicitly wants MCP URL elicitation.'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true, idempotentHint: false },
    _meta: { ...toolOAuthMetadata('begin_plan_upgrade'), ui: { visibility: ['model', 'app'] } },
  }, async ({ plan, delivery }, ctx) => {
    if (!isAdmin(actor)) return failure(checkoutRoleMessage);
    const secret = env.CONFIRMATION_SECRET;
    if (!secret || secret.length < 32) return failure('Billing confirmations are unavailable.');
    const codec = confirmationCodec(secret, actor);
    const state = ctx.mcpReq.requestState<Awaited<ReturnType<typeof codec.verify>>>();
    const digest = 'stripe-checkout:' + plan;
    if (state || ctx.mcpReq.inputResponses || ctx.mcpReq.droppedInputResponseKeys?.length) {
      if (!state || state.mode !== 'url' || state.digest !== digest || state.expires <= Date.now())
        return failure('The upgrade prompt expired or did not match. Open it again to continue.');
      return { content: [{ type: 'text', text: 'Check your company plan after completing the payment in Stripe. Only Stripe’s webhook updates the plan.' }] };
    }
    try {
      const url = await beginCheckout(env, actor, plan);
      if (delivery === 'url_prompt' && requestCapabilities(ctx)?.elicitation?.url !== undefined) {
        const token = await codec.mint({ mode: 'url', digest, expires: Date.now() + 120_000, nonce: crypto.randomUUID() }, ctx);
        return inputRequired({ requestState: token, inputRequests: {
          checkout: inputRequired.elicitUrl({ message: 'Open Stripe to continue managing your company’s test subscription.', url }),
        } });
      }
      return { content: [{ type: 'text', text: `Open this Stripe test link to continue: ${url}` }], structuredContent: { url } };
    } catch (error) {
      return billingFailure(error);
    }
  });
}

function billingFailure(error: unknown) {
  return failure(error instanceof BillingInputError ? error.message : 'Could not open Stripe test billing. Check the billing configuration and try again.');
}

export async function confirmWork(env: Env, actor: TenantContext, ctx: ServerContext,
  fallback: { confirmationToken?: string; answer?: string },
  work: { tool: string; args: unknown; summary: string; phrase: string; units: number },
) {
  const before = await meterCompany(env, actor, 0);
  if (before.remaining < work.units) return { reject: failure(quotaMessage(env.PUBLIC_URL, before, work.units)) };
  const prompt = await requireConfirmation(env, actor, ctx, fallback, {
    ...work, summary: `${work.summary} This uses ${work.units} of the ${before.limit} monthly usage units.`,
  });
  if (prompt) return { reject: prompt };
  const reserved = await meterCompany(env, actor, work.units);
  if (!reserved.allowed) return { reject: failure(quotaMessage(env.PUBLIC_URL, reserved, work.units)) };
  return { permit: { plan: reserved.plan, revision: reserved.revision } };
}

export function billingLanding() {
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Stockroom billing</title><main><h1>Stockroom billing</h1><p>Return to your Stockroom conversation and ask to see your company plan. Company owners and admins can open a Stripe test checkout or billing portal there.</p><p>If you just paid, check your plan again after Stripe confirms the change.</p></main></html>`, {
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });
}
