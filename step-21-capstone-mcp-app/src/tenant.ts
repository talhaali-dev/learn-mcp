import { ORG_CLAIM } from './auth';

export type TenantContext = Readonly<{
  orgId: string;
  userId: string;
  role: 'staff' | 'manager';
}>;

export async function resolveTenant(
  bindings: Env,
  claims: Record<string, unknown>,
): Promise<TenantContext | null> {
  const orgId = claims[ORG_CLAIM];
  const userId = claims.sub;
  if (typeof orgId !== 'string' || !orgId || typeof userId !== 'string' || !userId) return null;

  const membership = await bindings.AUTH_DB.prepare(
    'SELECT role FROM member WHERE organizationId = ? AND userId = ?',
  ).bind(orgId, userId).first<{ role: string }>();
  if (!membership) return null;
  const roles = membership.role.split(',');
  if (roles.includes('admin') || roles.includes('owner')) return { orgId, userId, role: 'manager' };
  if (roles.includes('member')) return { orgId, userId, role: 'staff' };
  return null;
}

export type TenantEnvelope = Pick<TenantContext, 'orgId' | 'userId'> & { requestId: string };

export function tenantEnvelope(actor: Pick<TenantContext, 'orgId' | 'userId'>): TenantEnvelope {
  return { orgId: actor.orgId, userId: actor.userId, requestId: crypto.randomUUID() };
}

export function resolveEnvelope(bindings: Env, actor: TenantEnvelope) {
  return resolveTenant(bindings, { [ORG_CLAIM]: actor.orgId, sub: actor.userId });
}

export function isAdmin(actor: TenantContext) {
  return actor.role === 'manager';
}

export function tenantKey(actor: Pick<TenantContext, 'orgId'>) {
  return `org:${actor.orgId}:usage`;
}
