import { z } from 'zod';
import { requestCorrelation, spanContextSchema } from './telemetry';
import { ORG_CLAIM } from './auth';

export type Tier = 'shared' | 'enterprise';
export type TenantContext = Readonly<{ orgId: string; userId: string; role: string; tier: Tier; databaseBinding: 'HYPERDRIVE' | 'ENTERPRISE_HYPERDRIVE' }>;
export const tenantEnvelopeSchema = z.strictObject({
  orgId: z.string().min(1).max(128), userId: z.string().min(1).max(128), requestId: z.uuid(),
  trace: spanContextSchema.optional(),
});
export type TenantEnvelope = Readonly<z.infer<typeof tenantEnvelopeSchema>>;

export function tenantKey(ctx: Pick<TenantContext, 'orgId'>, ...parts: string[]): string {
  if (!ctx.orgId || parts.some((part) => !part || part.includes(':'))) throw new Error('Invalid tenant key part.');
  return ['org', ctx.orgId, ...parts].join(':');
}

export function tenantObjectName(ctx: Pick<TenantContext, 'orgId' | 'userId'>): string {
  return tenantKey(ctx, 'user', ctx.userId);
}

export function tenantEnvelope(ctx: Pick<TenantContext, 'orgId' | 'userId'>, requestId?: string): TenantEnvelope {
  const correlation = requestId === undefined ? requestCorrelation() : { requestId };
  if (!correlation.requestId) throw new Error('A request ID is required.');
  return { orgId: ctx.orgId, userId: ctx.userId, ...correlation };
}

// Membership is read on every MCP request; the token contributes identity only.
export async function resolveTenant(bindings: Env, claims: Record<string, unknown>): Promise<TenantContext | null> {
  const orgId = claims[ORG_CLAIM];
  const userId = claims.sub;
  if (typeof orgId !== 'string' || !orgId || typeof userId !== 'string' || !userId) return null;
  await bindings.AUTH_DB.prepare(
    "INSERT OR IGNORE INTO tenants (org_id, tier, database_binding) VALUES (?, 'shared', 'HYPERDRIVE')",
  ).bind(orgId).run();
  const membership = await bindings.AUTH_DB.prepare(
    'SELECT m.role, t.tier, t.database_binding FROM member m JOIN tenants t ON t.org_id = m.organizationId WHERE m.organizationId = ? AND m.userId = ?',
  ).bind(orgId, userId).first<{ role: string; tier: Tier; database_binding: TenantContext['databaseBinding'] }>();
  if (!membership) return null;
  if (membership.tier === 'shared' && membership.database_binding === 'HYPERDRIVE')
    return { orgId, userId, role: membership.role, tier: 'shared', databaseBinding: 'HYPERDRIVE' };
  if (membership.tier === 'enterprise' && membership.database_binding === 'ENTERPRISE_HYPERDRIVE')
    return { orgId, userId, role: membership.role, tier: 'enterprise', databaseBinding: 'ENTERPRISE_HYPERDRIVE' };
  return null;
}

export function isAdmin(ctx: TenantContext): boolean {
  return ctx.role.split(',').some((role) => role === 'admin' || role === 'owner');
}

export function canWriteSales(ctx: TenantContext): boolean {
  return ctx.role.split(',').includes('member') || isAdmin(ctx);
}

// Background handlers use this before each consequential action, rather than trusting an old role.
export async function resolveEnvelope(bindings: Env, envelope: TenantEnvelope): Promise<TenantContext | null> {
  if (!envelope.requestId) return null;
  return resolveTenant(bindings, { [ORG_CLAIM]: envelope.orgId, sub: envelope.userId });
}
