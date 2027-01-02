import { db } from "@community-bot/db";
import * as schema from "@community-bot/db/schema/auth";
import { env } from "@community-bot/env/server";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { devLoginEnabled, devLoginPlugin } from "./dev-login";
import { socialProviders } from "./sign-in";

const localDev = devLoginEnabled(
  env.NODE_ENV,
  env.DEV_LOGIN,
  env.BETTER_AUTH_URL,
);
if (!env.BETTER_AUTH_URL || !env.BETTER_AUTH_SECRET)
  throw new Error("Web requires BETTER_AUTH_URL and BETTER_AUTH_SECRET");
if (env.NODE_ENV === "production" && !env.OWNER_EMAIL)
  throw new Error("Web requires OWNER_EMAIL in production");

const ownerEmail = env.OWNER_EMAIL?.toLowerCase() ?? (localDev ? "dev@localhost" : undefined);

export async function isOwner(user: { id: string; email: string; emailVerified: boolean }) {
  if (!user.emailVerified || user.email.toLowerCase() !== ownerEmail) return false;
  if (localDev) return true;
  const accounts = await db.query.account.findMany({
    columns: { providerId: true },
    where: (account, { eq }) => eq(account.userId, user.id),
  });
  return accounts.length > 0 && accounts.every(({ providerId }) => providerId === "google");
}

function clearSignInTokens<T extends { providerId?: string }>(account: T) {
  const viewerProvider = account.providerId === "discord" || account.providerId === "twitch";
  return { data: {
    ...account, idToken: null,
    ...(viewerProvider ? { accessToken: null, refreshToken: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null } : {}),
  } };
}

export const auth = betterAuth({
  database: drizzleAdapter(db, { provider: "pg", schema }),
  trustedOrigins: [env.BETTER_AUTH_URL],
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  disabledPaths: ["/get-access-token", "/refresh-token", "/link-social", "/unlink-account"],
  account: {
    encryptOAuthTokens: true,
    storeAccountCookie: false,
    accountLinking: { enabled: false },
  },
  socialProviders,
  hooks: {
    before: createAuthMiddleware(async ({ path, body }) => {
      if (path === "/sign-in/social" && (body?.provider === "discord" || body?.provider === "twitch")
        && (body.scopes?.length || Object.keys(body.additionalParams ?? {}).length))
        throw new APIError("BAD_REQUEST", { message: "Use the standard sign-in permissions for this provider." });
    }),
  },
  user: {
    async validateUserInfo({ user, source }) {
      if (source.method !== "oauth") return;
      if (user.emailVerified !== true || !user.email)
        return { error: "email_not_verified", errorDescription: "Verify your email with your sign-in provider first." };
      const matchesOwner = user.email.toLowerCase() === ownerEmail;
      if (source.oauth?.providerId !== "google") {
        if (matchesOwner)
          return { error: "owner_google_required", errorDescription: "The workspace owner signs in with Google." };
        return;
      }
      const id = user.id;
      if (ownerEmail && !matchesOwner && source.action === "sign-in" && id) {
        const existing = await db.query.user.findFirst({
          columns: { email: true },
          where: (accountUser, { eq }) => eq(accountUser.id, id),
        });
        if (existing?.email.toLowerCase() === ownerEmail)
          return { error: "owner_google_required", errorDescription: "Use the verified Google email configured for the workspace owner." };
      }
    },
  },
  databaseHooks: {
    // A verified session permits linking personal accounts; protected procedures separately require staff access.
    user: {
      create: {
        before: async (user) => {
          if (!user.emailVerified)
            throw new APIError("FORBIDDEN", {
              message: "Verify your email with your sign-in provider first.",
            });
          return { data: user };
        },
      },
    },
    session: {
      create: {
        before: async (session, ctx) => {
          const user = await ctx?.context.internalAdapter.findUserById(
            session.userId,
          );
          if (!user?.emailVerified) throw new APIError("FORBIDDEN");
          return { data: session };
        },
      },
    },
    account: {
      create: { before: async (account) => clearSignInTokens(account) },
      update: { before: async (account) => clearSignInTokens(account) },
    },
  },
  plugins: [
    ...(localDev ? [devLoginPlugin(env.OWNER_EMAIL)] : []),
    nextCookies(),
  ],
});
