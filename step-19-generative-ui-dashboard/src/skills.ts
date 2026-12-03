import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { forTenant } from './db';
import { readPlaybook, renderPlaybook, companyFrontmatter, type Playbook } from './playbook';
import type { TenantContext } from './tenant';
import { monthlySalesReview } from './generated/skills';

export const sharedSkillUri = 'skill://monthly-sales-review/SKILL.md';
export const companySkillUri = 'skill://company-playbook/SKILL.md';
const privateCache = { resultType: 'complete' as const, ttlMs: 0, cacheScope: 'private' as const };
const publicCache = { resultType: 'complete' as const, ttlMs: 300000, cacheScope: 'public' as const };
const sharedFrontmatter = {
  name: 'monthly-sales-review',
  description: 'Prepare a monthly performance review for the connected Stockroom company. Combine period totals, revenue trends and supporting views as requested.',
};

async function entry(uri: string, frontmatter: typeof sharedFrontmatter, text: string) {
  const bytes = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const digest = `sha256:${Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  return { uri, frontmatter, resources: [{ uri, digest, size: bytes.byteLength }] };
}

export function registerSkills(server: McpServer, bindings: Env, principal: TenantContext,
  loadCompany: () => Promise<Playbook | null> = () => forTenant(bindings, principal, (db) => readPlaybook(db, principal))): void {
  server.server.registerCapabilities({ resources: {}, extensions: { 'io.modelcontextprotocol/skills': {} } });
  const sharedEntry = () => entry(sharedSkillUri, sharedFrontmatter, monthlySalesReview);
  const companyEntry = async () => {
    const playbook = await loadCompany();
    return playbook ? entry(companySkillUri, companyFrontmatter, renderPlaybook(playbook)) : null;
  };

  const request = z.object({ uri: z.string() }).passthrough();
  const listRequest = z.object({ cursor: z.string().optional() }).passthrough();
  const result = z.object({ resultType: z.literal('complete'), ttlMs: z.number(), cacheScope: z.enum(['public', 'private']) }).passthrough();
  server.server.setRequestHandler('skills/list', { params: listRequest, result }, async ({ cursor }) => {
    if (cursor) throw new Error('Invalid skills cursor.');
    const shared = await sharedEntry();
    const company = await companyEntry();
    return { ...privateCache, skills: company ? [shared, company] : [shared] };
  });
  server.server.setRequestHandler('skills/get', { params: request, result }, async ({ uri }) => {
    if (uri === sharedSkillUri) return { ...publicCache, skill: await sharedEntry() };
    if (uri === companySkillUri) {
      const company = await companyEntry();
      if (company) return { ...privateCache, skill: company };
    }
    throw new Error('Unknown skill URI.');
  });

  server.registerResource('Monthly sales review skill', sharedSkillUri,
    { mimeType: 'text/markdown', cacheHint: { ttlMs: 300000, cacheScope: 'public' } },
    async () => ({ ...publicCache, contents: [{ uri: sharedSkillUri, mimeType: 'text/markdown', text: monthlySalesReview }] }));
  server.registerResource('Company playbook skill', companySkillUri,
    { mimeType: 'text/markdown', cacheHint: { ttlMs: 0, cacheScope: 'private' } },
    async () => {
      const playbook = await loadCompany();
      if (!playbook) throw new Error('Company playbook is not configured.');
      return { ...privateCache, contents: [{ uri: companySkillUri, mimeType: 'text/markdown', text: renderPlaybook(playbook) }] };
    });
}
