# Stockroom sales assistant threat model

## Assets and boundaries

Protect tenant sales data and policy documents, memberships, credentials, draft orders, report approvals and the integrity of order and job records. Callers include anonymous traffic, signed-in members, company admins and MCP hosts acting for them. A compromised client, another tenant, a former member and a record author all have different levels of access.

The Worker is the boundary for OAuth and MCP tools, resources, skills, widget calls, Tasks and Events. D1 holds identity and tenant routing. Neon and Hyperdrive hold business data. KV and Durable Objects hold tenant settings and per-user state. Queue and Workflow handlers cross a time boundary and must resolve current authority independently. Stockroom publishes no standalone MCP prompts in this step.

## Ranked risks

1. An access token intended for a different resource, or a token with insufficient scopes, is accepted.
2. A caller receives another tenant's data through IDs, caches, extensions or background jobs.
3. Stored or imported text influences a destructive action, or a prior confirmation is reused.
4. Background work continues after its requester or approver loses authority.
5. Large or malformed input exhausts resources or slips through validation.
6. Credentials or private payloads leak through errors, audit logs or output.

## Controls and verification

| Risk | Control | Evidence |
| --- | --- | --- |
| Wrong or expired access token | Better Auth verifies the signature, issuer and audience against the Worker’s authorization server and exact `/mcp` URL. The Worker also requires an unexpired `exp` claim. Downstream code gets tenant identity and scopes without the bearer token. | `test/auth.spec.ts` covers absent credentials and trusted fixtures with the wrong audience, wrong issuer or expired lifetime. |
| Excess permissions | Every tool and Tasks or Events operation has an explicit scope policy. The read scope is required to connect. Writes require the write scope and a current sales write role. Administrative operations require the admin scope and a current company admin role. | OAuth and D1-backed tests in `test/auth.spec.ts` cover read-only authorization, role changes and removed memberships. |
| Tenant leaks | The verified organization and user determine the request context. Neon row-level security, tenant-prefixed cache and object keys, and private company skill results reinforce the application checks. | `tests/tenancy/isolation.spec.ts`, `test/skills.spec.ts`, `test/user-state.spec.ts`, and the Neon-backed `npm run verify:tenancy`. |
| Unauthorized irreversible actions | Protected tools return a form-mode confirmation or a two-call fallback. The HMAC binds approval to the company, user, client, tool, arguments and a two-minute expiry. The user’s Durable Object consumes the nonce once. Draft operations also compare the saved draft with the approved snapshot. | `test/auth.spec.ts` covers both request flows, changed arguments, missing or incorrect answers and cross-company replay. `test/user-state.spec.ts` covers concurrent consumption and expiry. |
| Untrusted database, import and event text | Tool results label returned business text as untrusted. Widgets display data as React text. Inputs use strict schemas, and the server independently gates protected writes. | `test/auth.spec.ts` reads a text fixture and verifies that a draft remains intact before explicit confirmation. Stockroom currently has no order-note field, so the test uses draft data. |
| Stale background authority | Queue consumers check current membership and importer permissions before row writes. Event dispatch and delivery recheck current membership. Report publication checks both current membership and the approver’s current admin role where manager approval is required. | `test/imports.spec.ts` covers removal and demotion between the initial check and a row mutation. `npm run smoke:import` and `npm run smoke:report` exercise those cases with Neon. |
| Resource exhaustion and accidental disclosure | The Worker bounds request bodies and tool input schemas. Durable Objects enforce per-company, per-user limits of 120 requests and 20 write attempts per minute. Audit records contain an internal actor ID, operation, time and outcome. Cloudflare invocation logging is disabled to keep OAuth request URLs out of collected Worker logs. | `test/auth.spec.ts` checks malformed and oversized requests and audit redaction. `test/user-state.spec.ts` checks the write limit under concurrency. |

The fallback depends on the MCP host relaying the user’s answer. The server verifies the exact action and consumes the token once. The token itself cannot establish who typed the answer. The widgets collect their answer from a user input field.

## Configuration and rotation

- **Confirmation signing.** Store a separate random `CONFIRMATION_SECRET` of at least 32 bytes as a Worker secret, and use a separate value for local development. Rotate it by replacing the secret. In-flight confirmations will need to start again. [Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
- **Better Auth.** Replace `BETTER_AUTH_SECRET` through the Worker secret store and test sign-in, OAuth consent and reconnection. If a signing key or access token was exposed, handle signing-key rotation and token revocation separately. Plan for users to reconnect if their sessions or grants are invalidated.
- **Database credentials.** Rotate the connector password on the affected Step 18 Neon branch. Update its Hyperdrive origin and any `NEON_URL` or `ENTERPRISE_NEON_URL` secrets and development values that use it. Verify both tenant routes before retiring the old credentials. Keep the connector role subject to row-level security.
- **Audit.** Filter for `mcp.operation` and event-delivery refusals. Restrict log access to the operators who need it. [Cloudflare Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/)

## Live client checks

Connect each client to the deployed Step 18 `/mcp` URL and verify a read, a denied call under a read-only token, and a protected operation that leaves state unchanged until confirmation. Exercise the two-call path when the client does not support form elicitation. Use disposable orders and members for writes. Record client results separately from the local test results.
