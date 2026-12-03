import { env } from 'cloudflare:workers';
import { getMigrations } from 'better-auth/db/migration';
import { beforeAll, expect, it } from 'vitest';
import { createAuth, ORG_CLAIM } from '../../src/auth';
import { resolveTenant, resolveEnvelope, tenantEnvelope, tenantKey, tenantObjectName, isAdmin } from '../../src/tenant';
import { tenantConnection } from '../../src/db';

const shared = 'shared-test-org';
const dedicated = 'enterprise-test-org';
const alice = 'alice-test-user';
const bob = 'bob-test-user';
const claims = (orgId: string, userId: string) => ({ [ORG_CLAIM]: orgId, sub: userId });

beforeAll(async () => {
  const auth = createAuth(env, 'http://localhost:8787');
  await (await getMigrations(auth.options)).runMigrations();
  await env.AUTH_DB.exec(`CREATE TABLE IF NOT EXISTS tenants (org_id TEXT PRIMARY KEY REFERENCES organization(id) ON DELETE CASCADE, tier TEXT NOT NULL, database_binding TEXT NOT NULL);`);
  const now = Date.now();
  for (const [id, email] of [[alice, 'alice-isolation@example.com'], [bob, 'bob-isolation@example.com']]) {
    await env.AUTH_DB.prepare('INSERT OR IGNORE INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)')
      .bind(id, id, email, now, now).run();
  }
  for (const [id, tier, binding] of [[shared, 'shared', 'HYPERDRIVE'], [dedicated, 'enterprise', 'ENTERPRISE_HYPERDRIVE']]) {
    await env.AUTH_DB.prepare('INSERT OR IGNORE INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)')
      .bind(id, id, id, now).run();
    await env.AUTH_DB.prepare('INSERT OR REPLACE INTO tenants (org_id, tier, database_binding) VALUES (?, ?, ?)')
      .bind(id, tier, binding).run();
  }
  await env.AUTH_DB.prepare('INSERT OR IGNORE INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)')
    .bind('alice-membership', shared, alice, 'admin', now).run();
  await env.AUTH_DB.prepare('INSERT OR IGNORE INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)')
    .bind('bob-membership', dedicated, bob, 'member', now).run();
});

it('rejects a token for a company the user does not belong to', async () => {
  expect(await resolveTenant(env, claims(dedicated, alice))).toBeNull();
  expect(await resolveTenant(env, claims(shared, bob))).toBeNull();
  expect(await resolveTenant(env, { sub: alice })).toBeNull();
  const context = await resolveTenant(env, claims(shared, alice));
  expect(context?.orgId).toBe(shared);
  expect(context?.tier).toBe('shared');
});

it('takes a demotion and removal into account on the next request', async () => {
  await env.AUTH_DB.prepare('UPDATE member SET role = ? WHERE id = ?').bind('member', 'alice-membership').run();
  const demoted = await resolveTenant(env, claims(shared, alice));
  expect(demoted && isAdmin(demoted)).toBe(false);
  await env.AUTH_DB.prepare('DELETE FROM member WHERE id = ?').bind('alice-membership').run();
  expect(await resolveTenant(env, claims(shared, alice))).toBeNull();
  expect(await resolveEnvelope(env, tenantEnvelope({ orgId: shared, userId: alice }, 'later-job'))).toBeNull();
});

it('keeps keys, object names, envelopes and routes company scoped', async () => {
  const a = { orgId: shared, userId: alice };
  const b = { orgId: dedicated, userId: bob };
  expect(tenantKey(a, 'settings')).not.toBe(tenantKey(b, 'settings'));
  expect(tenantObjectName(a)).not.toBe(tenantObjectName(b));
  expect(tenantEnvelope(a, 'request-1')).toEqual({ orgId: shared, userId: alice, requestId: 'request-1' });
  expect(() => tenantKey(a, 'another:org')).toThrow();
  const enterprise = await resolveTenant(env, claims(dedicated, bob));
  expect(enterprise?.tier).toBe('enterprise');
  expect(tenantConnection(env, enterprise!)).toContain('stockroom_enterprise');
});
