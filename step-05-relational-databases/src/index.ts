import { z } from 'zod';
import { env } from 'cloudflare:workers';
import { type AuthInfo, McpServer } from '@modelcontextprotocol/server';
import { createMcpHandler } from 'agents/mcp/server';
import { requireMcpAuth } from '@better-auth/mcp';
import { oauthProviderAuthServerMetadata, oauthProviderOpenIdConfigMetadata } from '@better-auth/oauth-provider';
import { createAuth, SALES_SCOPE, ORG_CLAIM } from './auth';
import { authPage, authUiJs } from './auth-pages';
import { businessQuestion, businessSql, comparisonQuestion, comparisonSql, describeSalesSchema, describeSalesConstraints, querySales } from './sales';

type Principal = { orgId: string; userId: string; role: string };
const rowsSchema = z.array(z.record(z.string(), z.unknown()));

function failure(message: string) {
  return { isError: true, content: [{ type: 'text' as const, text: message }] };
}

function createServer(principal: Principal): McpServer {
  const server = new McpServer({ name: 'stockroom-sales', version: '1.0.0' });

  server.registerTool('describe_schema', {
    title: 'Describe sales schema',
    description: 'Show the five Stockroom sales tables, columns, primary keys and company ownership. Use this when explaining how sales data is organized.',
    inputSchema: z.object({}),
    outputSchema: z.object({ columns: rowsSchema, constraints: rowsSchema }),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, async () => {
    try {
      const [columns, constraints] = await Promise.all([describeSalesSchema(env.NEON_URL), describeSalesConstraints(env.NEON_URL)]);
      return { content: [{ type: 'text', text: `The sales schema has ${columns.length} columns across five tables. Every table key begins with org_id.` }], structuredContent: { columns, constraints } };
    } catch {
      return failure('Could not describe the sales schema. Check the Neon connection and migrations, then retry.');
    }
  });

  server.registerTool('answer_business_question', {
    title: 'Answer a sales question',
    description: 'Answer one named sales question using reviewed SQL over only the company bound to this connection. Choose from monthly revenue, top products, best customers, order counts, order value, city, category, units and largest orders. Never accepts SQL.',
    inputSchema: z.object({ question: businessQuestion.describe('Which fixed sales report to run.') }),
    outputSchema: z.object({ question: businessQuestion, rows: rowsSchema }),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, async ({ question }) => {
    try {
      const rows = await querySales(env.NEON_URL, businessSql[question], principal.orgId);
      return { content: [{ type: 'text', text: `${question}: ${rows.length} row(s) for the connected company.` }], structuredContent: { question, rows } };
    } catch {
      return failure('Could not answer the sales question. Check the Neon connection and migrations, then retry.');
    }
  });

  server.registerTool('compare_designs', {
    title: 'Compare flat and normalized sales designs',
    description: 'Run the same named comparison for the connected company against the flat staging import and the normalized schema. Shows missing bundled products or conflicting customer cities.',
    inputSchema: z.object({ question: comparisonQuestion.describe('Choose monthly_revenue, top_products or customer_cities.') }),
    outputSchema: z.object({ question: comparisonQuestion, flat: rowsSchema, normalized: rowsSchema, explanation: z.string() }),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, async ({ question }) => {
    try {
      const selected = comparisonSql[question];
      const [flat, normalized] = await Promise.all([
        querySales(env.NEON_URL, selected.flat, principal.orgId),
        querySales(env.NEON_URL, selected.normalized, principal.orgId),
      ]);
      return { content: [{ type: 'text', text: selected.explanation }], structuredContent: { question, flat, normalized, explanation: selected.explanation } };
    } catch {
      return failure('Could not compare the designs. Check the Neon connection and migrations, then retry.');
    }
  });

  server.registerTool('list_company_members', {
    title: 'List company members',
    description: 'For company admins only: list members of the company bound to this connection. No company ID input is accepted.',
    inputSchema: z.object({ limit: z.number().int().min(1).max(50).default(20), offset: z.number().int().min(0).default(0) }),
    outputSchema: z.object({ members: z.array(z.object({ id: z.string(), name: z.string(), email: z.string(), role: z.string() })) }),
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, async ({ limit, offset }) => {
    if (principal.role !== 'admin' && principal.role !== 'owner') return failure('403 Forbidden: only company admins can list members.');
    try {
      const result = await env.AUTH_DB.prepare(
        'SELECT member.id AS id, user.name AS name, user.email AS email, member.role AS role FROM member JOIN user ON user.id = member.userId WHERE member.organizationId = ? ORDER BY member.createdAt LIMIT ? OFFSET ?',
      ).bind(principal.orgId, limit, offset).all<{ id: string; name: string; email: string; role: string }>();
      const members = result.results;
      return { content: [{ type: 'text', text: `Found ${members.length} company member(s).` }], structuredContent: { members } };
    } catch {
      return failure('Could not list company members. Try again shortly.');
    }
  });

  return server;
}

// The handler is module-scoped; each request gets a server bound to its verified principal.
const handleMcp = createMcpHandler((ctx) => {
  const principal = ctx.authInfo?.extra?.principal as Principal | undefined;
  if (!principal) throw new Error('Missing verified principal.');
  return createServer(principal);
}, { route: '/mcp', legacy: 'reject' });

export default {
  async fetch(request, bindings) {
    const url = new URL(request.url);
    if (!bindings.PUBLIC_URL) return new Response('PUBLIC_URL is not configured.', { status: 503 });
    const publicOrigin = new URL(bindings.PUBLIC_URL).origin;
    if (url.origin !== publicOrigin) return new Response('Unexpected host.', { status: 400 });
    const auth = createAuth(bindings, publicOrigin);
    if (url.pathname === '/auth-ui.js') {
      return new Response(authUiJs, { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
    }
    if (['/sign-in', '/select-organization', '/consent'].includes(url.pathname)) return authPage(request, bindings);
    if (url.pathname === '/.well-known/oauth-authorization-server' || url.pathname === '/.well-known/oauth-authorization-server/api/auth') return oauthProviderAuthServerMetadata(auth)(request);
    if (url.pathname === '/.well-known/openid-configuration') return oauthProviderOpenIdConfigMetadata(auth)(request);
    if (url.pathname.startsWith('/api/auth/') || url.pathname.startsWith('/.well-known/oauth-protected-resource')) return auth.handler(request);
    if (url.pathname !== '/mcp') return new Response('Not found', { status: 404 });
    return requireMcpAuth(auth, async (authorizedRequest, claims) => {
      const orgId = claims[ORG_CLAIM];
      if (typeof claims.sub !== 'string' || typeof orgId !== 'string') {
        return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32003, message: 'Company identity is missing from this token.' } }, { status: 403 });
      }
      const membership = await bindings.AUTH_DB.prepare(
        'SELECT role FROM member WHERE organizationId = ? AND userId = ?',
      ).bind(orgId, claims.sub).first<{ role: string }>();
      if (!membership) return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32003, message: 'Company membership is no longer active.' } }, { status: 403 });
      const principal: Principal = { orgId, userId: claims.sub, role: membership.role };
      const authInfo: AuthInfo = {
        token: authorizedRequest.headers.get('authorization')?.replace(/^Bearer /i, '') ?? '',
        clientId: String(claims.client_id ?? claims.azp ?? ''),
        scopes: typeof claims.scope === 'string' ? claims.scope.split(' ') : [],
        expiresAt: claims.exp,
        resource: new URL(`${url.origin}/mcp`),
        extra: { principal },
      };
      return handleMcp.fetch(authorizedRequest, { authInfo });
    }, { resource: `${publicOrigin}/mcp`, requiredScopes: [SALES_SCOPE], challengeScopes: [SALES_SCOPE] })(request);
  },
} satisfies ExportedHandler<Env>;
