import { env } from "@community-bot/env/server";
import type { BetterAuthOptions } from "better-auth";
import { z } from "zod";

const twitchUser = z.object({
  data: z.tuple([z.object({
    id: z.string().regex(/^\d{1,20}$/),
    login: z.string().min(1),
    display_name: z.string().optional(),
    profile_image_url: z.string().optional(),
    email: z.string().optional(),
  })]),
});
const twitchClientId = env.TWITCH_LOGIN_CLIENT_ID;

export const socialProviders = {
  ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? {
    google: {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      disableIdTokenSignIn: true,
    },
  } : {}),
  ...(env.DISCORD_LOGIN_CLIENT_ID && env.DISCORD_LOGIN_CLIENT_SECRET ? {
    discord: {
      clientId: env.DISCORD_LOGIN_CLIENT_ID,
      clientSecret: env.DISCORD_LOGIN_CLIENT_SECRET,
      disableIdTokenSignIn: true,
      prompt: "consent",
      mapProfileToUser: (profile) => ({ emailVerified: profile.verified === true, image: undefined }),
    },
  } : {}),
  ...(twitchClientId && env.TWITCH_LOGIN_CLIENT_SECRET ? {
    twitch: {
      clientId: twitchClientId,
      clientSecret: env.TWITCH_LOGIN_CLIENT_SECRET,
      disableIdTokenSignIn: true,
      getUserInfo: async ({ accessToken }) => {
        if (!accessToken) return null;
        // Helix supplies email only for the verified owner of the user token.
        const response = await fetch("https://api.twitch.tv/helix/users", {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Client-Id": twitchClientId,
          },
          redirect: "error",
          signal: AbortSignal.timeout(10000),
        }).catch(() => null);
        if (!response?.ok) return null;
        const parsed = twitchUser.safeParse(await response.json().catch(() => null));
        if (!parsed.success) return null;
        const [profile] = parsed.data.data;
        const email = z.email().safeParse(profile.email);
        if (!email.success) return null;
        return {
          user: { name: profile.display_name || profile.login, email: email.data, emailVerified: true },
          data: { sub: profile.id, preferred_username: profile.login, email: email.data, email_verified: true, picture: profile.profile_image_url ?? "" },
        };
      },
    },
  } : {}),
} satisfies BetterAuthOptions["socialProviders"];

export const configuredSignInProviders = Object.keys(socialProviders) as Array<keyof typeof socialProviders>;
