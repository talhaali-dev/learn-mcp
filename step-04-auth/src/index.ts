import { z } from "zod";
import { env } from "cloudflare:workers";
import { type AuthInfo, McpServer, ResourceNotFoundError, ResourceTemplate } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { requireMcpAuth } from "@better-auth/mcp";
import { oauthProviderAuthServerMetadata, oauthProviderOpenIdConfigMetadata } from "@better-auth/oauth-provider";
import { createAuth, NOTES_SCOPE, ORG_CLAIM } from "./auth";
import { authPage, authUiJs } from "./auth-pages";

const noteSchema = z.object({
  id: z.string(),
  accountName: z.string(),
  body: z.string(),
  kind: z.enum(["call", "meeting", "follow_up", "general"]),
  createdAt: z.string(),
});
type Note = z.infer<typeof noteSchema>;
const noteSummarySchema = noteSchema.omit({ body: true }).extend({ preview: z.string() });

const noteId = z.uuid().describe("ID returned by create_note or list_notes.");
type Principal = { orgId: string; userId: string; role: string };
const prefixFor = ({ orgId, userId }: Principal) => `org:${orgId}:user:${userId}:note:`;
const keyFor = (principal: Principal, id: string) => `${prefixFor(principal)}${id}`;

function failure(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

function createServer(principal: Principal): McpServer {
  const server = new McpServer({ name: "stockroom-notes", version: "1.0.0" });

  server.registerResource(
    "account-note",
    new ResourceTemplate("note://{id}", {
      list: async () => {
        const resources: Array<{ uri: string; name: string; description: string; mimeType: string }> = [];
        let cursor: string | undefined;
        do {
          const page = await env.NOTES.list({ prefix: prefixFor(principal), limit: 1000, cursor });
          const notes = await Promise.all(page.keys.map((key) => env.NOTES.get<Note>(key.name, "json")));
          for (const note of notes) {
            if (note) resources.push({
              uri: `note://${note.id}`,
              name: `${note.accountName} (${note.kind})`,
              description: `Account note from ${note.createdAt}`,
              mimeType: "text/plain",
            });
          }
          cursor = page.list_complete ? undefined : page.cursor;
        } while (cursor);
        return { resources };
      },
    }),
    {
      title: "Stockroom account note",
      description: "Read a saved account note by its note:// URI.",
      mimeType: "text/plain",
    },
    async (uri, { id }) => {
      if (typeof id !== "string" || !noteId.safeParse(id).success) {
        throw new ResourceNotFoundError(uri.href, "Invalid note ID.");
      }
      const note = await env.NOTES.get<Note>(keyFor(principal, id), "json");
      if (!note) throw new ResourceNotFoundError(uri.href);
      return {
        contents: [{
          uri: uri.href,
          mimeType: "text/plain",
          text: `${note.accountName} — ${note.kind} (${note.createdAt})\n\n${note.body}`,
        }],
      };
    },
  );

  server.registerPrompt(
    "summarize_notes",
    {
      title: "Summarize account notes",
      description: "Summarize saved Stockroom account notes, optionally focused on a tag or topic.",
      argsSchema: z.object({ tag: z.string().trim().min(1).max(60).optional() }),
    },
    ({ tag }) => ({
      messages: [{
        role: "user",
        content: {
          type: "text",
          text: `Summarize my saved Stockroom account notes${tag ? ` related to ${tag}` : ""}. Use list_notes to find note IDs, then get_note or read their note:// resources for the full text. Cover the main customer requests and follow-up actions. Cite each note by its ID. If there are no matching notes, say so.`,
        },
      }],
    }),
  );

  server.registerTool(
    "list_notes",
    {
      title: "List account notes",
      description: "List Stockroom account notes, up to the requested page size. Returns note IDs for get_note or delete_note; use get_note to read one full note.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(50).default(20).describe("Maximum notes in this page, from 1 to 50."),
        cursor: z.string().min(1).max(1024).optional().describe("Cursor returned by a previous list_notes page."),
      }),
      outputSchema: z.object({ notes: z.array(noteSummarySchema), nextCursor: z.string().nullable() }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ limit, cursor }) => {
      try {
        const page = await env.NOTES.list({ prefix: prefixFor(principal), limit, cursor });
        const notes = (await Promise.all(page.keys.map((key) => env.NOTES.get<Note>(key.name, "json")))).filter(
          (note): note is Note => note !== null,
        );
        const summaries = notes.map(({ id, accountName, kind, createdAt, body }) => ({
          id,
          accountName,
          kind,
          createdAt,
          preview: body.length > 120 ? `${body.slice(0, 117)}...` : body,
        }));
        const nextCursor = page.list_complete ? null : page.cursor;
        return {
          content: [{ type: "text", text: `Found ${summaries.length} note(s).${nextCursor ? " More notes are available." : ""}` }],
          structuredContent: { notes: summaries, nextCursor },
        };
      } catch {
        return failure("Could not list notes from storage. Try again shortly.");
      }
    },
  );

  server.registerTool(
    "get_note",
    {
      title: "Get an account note",
      description: "Read one Stockroom account note by its ID. Use list_notes first if the ID is unknown.",
      inputSchema: z.object({ id: noteId }),
      outputSchema: z.object({ note: noteSchema }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ id }) => {
      try {
        const note = await env.NOTES.get<Note>(keyFor(principal, id), "json");
        if (!note) return failure(`Note ${id} was not found. Use list_notes to find a valid ID.`);
        return {
          content: [{ type: "text", text: `Note ${id} for ${note.accountName}: ${note.body}` }],
          structuredContent: { note },
        };
      } catch {
        return failure("Could not read the note from storage. Try again shortly.");
      }
    },
  );

  server.registerTool(
    "create_note",
    {
      title: "Create an account note",
      description: "Save a new Stockroom account note for a named customer account. Returns the new note ID; use get_note to read it later.",
      inputSchema: z.object({
        accountName: z.string().trim().min(1).max(120).describe("Customer account this note concerns."),
        body: z.string().trim().min(1).max(2000).describe("Factual note text; do not include secrets."),
        kind: z.enum(["call", "meeting", "follow_up", "general"]).describe("Type of account activity."),
      }),
      outputSchema: z.object({ note: noteSchema }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ accountName, body, kind }) => {
      const note: Note = { id: crypto.randomUUID(), accountName, body, kind, createdAt: new Date().toISOString() };
      try {
        await env.NOTES.put(keyFor(principal, note.id), JSON.stringify(note));
        handleMcp.notify.resourcesChanged();
        return {
          content: [{ type: "text", text: `Created ${kind} note ${note.id} for ${accountName}.` }],
          structuredContent: { note },
        };
      } catch {
        return failure("Could not save the note. Try again shortly; check list_notes before retrying to avoid duplicates.");
      }
    },
  );

  server.registerTool(
    "delete_note",
    {
      title: "Delete an account note",
      description: "Permanently delete one Stockroom account note by ID after the user confirms the deletion. Use get_note first if the target is uncertain.",
      inputSchema: z.object({
        id: noteId,
        confirm: z.literal(true).describe("Set true only after the user explicitly confirms deleting this note."),
      }),
      outputSchema: z.object({ deletedId: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ id }) => {
      try {
        const key = keyFor(principal, id);
        if (!(await env.NOTES.get(key))) return failure(`Note ${id} was not found. Use list_notes to find a valid ID.`);
        await env.NOTES.delete(key);
        handleMcp.notify.resourcesChanged();
        return {
          content: [{ type: "text", text: `Deleted note ${id}.` }],
          structuredContent: { deletedId: id },
        };
      } catch {
        return failure("Could not delete the note. Check with get_note before retrying.");
      }
    },
  );

  server.registerTool(
    "list_company_members",
    {
      title: "List company members",
      description: "For company admins only: list members of the company bound to this connection. No company ID input is accepted.",
      inputSchema: z.object({ limit: z.number().int().min(1).max(50).default(20), offset: z.number().int().min(0).default(0) }),
      outputSchema: z.object({ members: z.array(z.object({ id: z.string(), name: z.string(), email: z.string(), role: z.string() })) }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ limit, offset }) => {
      if (principal.role !== "admin" && principal.role !== "owner") return failure("403 Forbidden: only company admins can list members.");
      try {
        const result = await env.AUTH_DB.prepare(
          'SELECT member.id AS id, user.name AS name, user.email AS email, member.role AS role FROM member JOIN user ON user.id = member.userId WHERE member.organizationId = ? ORDER BY member.createdAt LIMIT ? OFFSET ?',
        ).bind(principal.orgId, limit, offset).all<{ id: string; name: string; email: string; role: string }>();
        const members = result.results;
        return { content: [{ type: "text", text: `Found ${members.length} company member(s).` }], structuredContent: { members } };
      } catch {
        return failure("Could not list company members. Try again shortly.");
      }
    },
  );

  return server;
}

// The handler is module-scoped; each request gets a server bound to its verified principal.
const handleMcp = createMcpHandler((ctx) => {
  const principal = ctx.authInfo?.extra?.principal as Principal | undefined;
  if (!principal) throw new Error("Missing verified principal.");
  return createServer(principal);
}, { route: "/mcp", legacy: "reject" });

export default {
  async fetch(request, bindings) {
    const url = new URL(request.url);
    if (!bindings.PUBLIC_URL) return new Response("PUBLIC_URL is not configured.", { status: 503 });
    const publicOrigin = new URL(bindings.PUBLIC_URL).origin;
    if (url.origin !== publicOrigin) return new Response("Unexpected host.", { status: 400 });
    const auth = createAuth(bindings, publicOrigin);
    if (url.pathname === "/auth-ui.js") {
      return new Response(authUiJs, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    }
    if (["/sign-in", "/select-organization", "/consent"].includes(url.pathname)) {
      return authPage(request, bindings);
    }
    if (url.pathname === "/.well-known/oauth-authorization-server" || url.pathname === "/.well-known/oauth-authorization-server/api/auth") {
      return oauthProviderAuthServerMetadata(auth)(request);
    }
    if (url.pathname === "/.well-known/openid-configuration") {
      return oauthProviderOpenIdConfigMetadata(auth)(request);
    }
    if (url.pathname.startsWith("/api/auth/") || url.pathname.startsWith("/.well-known/oauth-protected-resource")) {
      return auth.handler(request);
    }
    if (url.pathname !== "/mcp") return new Response("Not found", { status: 404 });
    return requireMcpAuth(auth, async (authorizedRequest, claims) => {
      const orgId = claims[ORG_CLAIM];
      if (typeof claims.sub !== "string" || typeof orgId !== "string") {
        return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32003, message: "Company identity is missing from this token." } }, { status: 403 });
      }
      const membership = await bindings.AUTH_DB.prepare(
        'SELECT role FROM member WHERE organizationId = ? AND userId = ?',
      ).bind(orgId, claims.sub).first<{ role: string }>();
      if (!membership) return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32003, message: "Company membership is no longer active." } }, { status: 403 });
      const principal: Principal = { orgId, userId: claims.sub, role: membership.role };
      const authInfo: AuthInfo = {
        token: authorizedRequest.headers.get("authorization")?.replace(/^Bearer /i, "") ?? "",
        clientId: String(claims.client_id ?? claims.azp ?? ""),
        scopes: typeof claims.scope === "string" ? claims.scope.split(" ") : [],
        expiresAt: claims.exp,
        resource: new URL(`${url.origin}/mcp`),
        extra: { principal },
      };
      return handleMcp.fetch(authorizedRequest, { authInfo });
    }, { resource: `${publicOrigin}/mcp`, requiredScopes: [NOTES_SCOPE], challengeScopes: [NOTES_SCOPE] })(request);
  },
} satisfies ExportedHandler<Env>;
