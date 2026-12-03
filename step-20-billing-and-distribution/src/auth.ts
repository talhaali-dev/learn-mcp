import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";

export const ORG_CLAIM = "https://stockroom.example/organization-id";
export const SALES_SCOPE = "mcp:sales:read";
export const WRITE_SCOPE = "mcp:sales:write";
export const ADMIN_SCOPE = "mcp:sales:admin";
const oauthScopes = ["openid", "profile", "email", "offline_access", SALES_SCOPE, WRITE_SCOPE, ADMIN_SCOPE];

export function createAuth(bindings: Env, origin: string) {
  const auth = betterAuth({
    baseURL: origin,
    basePath: "/api/auth",
    secret: bindings.BETTER_AUTH_SECRET,
    logger: { disabled: true },
    database: bindings.AUTH_DB,
    disabledPaths: ["/token"],
    emailAndPassword: { enabled: true },
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      organization({ creatorRole: "admin" }),
      mcp({
        loginPage: "/sign-in",
        consentPage: "/consent",
        resource: `${origin}/mcp`,
        scopes: oauthScopes,
        // Older clients can register; CIMD needs a DNS-pinning transport unavailable to Workers fetch.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        clientRegistrationDefaultScopes: oauthScopes,
        refreshTokenReuseInterval: 0,
        postLogin: {
          page: "/select-organization",
          shouldRedirect: async ({ user, session, isContinuation }) => {
            const memberships = await bindings.AUTH_DB.prepare(
              'SELECT organizationId FROM member WHERE userId = ?',
            ).bind(user.id).all<{ organizationId: string }>();
            if (!memberships.results.some((member) => member.organizationId === session.activeOrganizationId)) return true;
            return !isContinuation && memberships.results.length > 1;
          },
          consentReferenceId: ({ session }) => {
            const orgId = session.activeOrganizationId as string | undefined;
            if (!orgId) throw new Error("Choose a company before connecting.");
            return orgId;
          },
        },
        customAccessTokenClaims: async ({ user, referenceId }) => {
          if (!user) throw new Error("A signed-in user is required for this token.");
          if (!referenceId) throw new Error("A company is required for this token.");
          const membership = await bindings.AUTH_DB.prepare(
            'SELECT role FROM member WHERE organizationId = ? AND userId = ?',
          ).bind(referenceId, user.id).first();
          if (!membership) throw new Error("Company membership is no longer active.");
          return { [ORG_CLAIM]: referenceId };
        },
      }),
    ],
  });
  return auth;
}
