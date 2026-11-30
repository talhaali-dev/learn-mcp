Live `/mcp` URL: https://learn-mcp-step-04.growwithtalhaofficial.workers.dev/mcp

# Step 04 implementation notes

The Step 03 notes server is now protected by Better Auth's MCP OAuth provider. Better Auth stores users, sessions, companies, memberships, OAuth clients, consents and signing keys in the Step 04 D1 database. The new database was created in Cloudflare; its schema is in `migrations/0001_auth.sql`. The migration has been applied locally and to the remote database.

## Sign-in and company selection

The Worker serves `/sign-in`, `/select-organization` and `/consent` pages for the authorization-code flow. A user's first connection creates a personal company with an admin membership. If the user belongs to several companies, they choose one during connection. Better Auth records that choice as the consent reference and writes its ID into the access token. Changing the active company later does not change an issued token's company.

Every `/mcp` request verifies the token's signature, issuer, audience, expiry and `mcp:notes` scope. The Worker then reads the user's current membership and role from D1. Notes use KV keys shaped `org:<orgId>:user:<userId>:note:<noteId>`. No tool, resource or prompt accepts a company or user ID. `list_company_members` is admin-only; demotion takes effect on the next request.

## Client registration

This Worker enables Dynamic Client Registration for Claude and ChatGPT compatibility. Better Auth also supports Client ID Metadata Documents, but its Workers deployment requires a transport that pins DNS results and refuses private addresses and redirects. Standard Workers `fetch` cannot provide that security guarantee, so CIMD is not advertised here. Public DCR clients can choose their display names; the consent page shows their client ID and callback destination without treating the name as verified.

## Configuration and checks

Copy `.dev.vars.example` to `.dev.vars`, replace `BETTER_AUTH_SECRET` with a random secret, and keep `PUBLIC_URL=http://localhost:8787` for local development. `PUBLIC_URL` pins the issuer and resource URL, so requests on another origin are rejected. The local tests run the generated migration in an isolated D1 database and cover OAuth discovery, a missing-token 401, the authorization-code flow, first-company creation, cross-user tool and resource isolation, and admin demotion. `npm run typecheck` and `npm test` pass (3 tests). The production Worker deployed successfully after moving Zod initialization ahead of the MCP SDK in `src/entry.ts` to avoid a bundling cycle. Public checks returned 200 for OAuth protected-resource and authorization-server metadata and `/sign-in`, and 401 with `WWW-Authenticate` for an unauthenticated `/mcp` request.

The deployed Worker has a generated `BETTER_AUTH_SECRET` and `PUBLIC_URL=https://learn-mcp-step-04.growwithtalhaofficial.workers.dev` set as production secrets. This step's email/password sign-up has no email verification service. Use test identities until an email verification path or external identity provider is configured. Optional enterprise SSO is not configured.

The first public sign-up attempt exposed a browser Content Security Policy error: the page blocked its own request to `/api/auth/sign-up/email`. The policy now permits same-origin `connect-src`; the regression test checks the header, and the redeployed `/sign-in` response includes it.
