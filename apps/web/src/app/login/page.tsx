import { env } from "@community-bot/env/server";
import { devLoginEnabled } from "@community-bot/auth/dev-login";
import { configuredSignInProviders } from "@community-bot/auth/sign-in";
import Login from "./login";

// OAuth availability comes from deployment-time environment values, not the image's build environment.
export const dynamic = "force-dynamic";

const callbackErrors = [
  "account_not_linked", "email_not_verified", "email_not_found", "unable_to_get_user_info", "owner_google_required",
];

export default async function LoginPage({ searchParams }: {
  searchParams: Promise<{ channel?: string | string[]; error?: string | string[] }>;
}) {
  const { channel, error } = await searchParams;
  const isChannelRelay = typeof channel === "string" && /^\d{1,20}$/.test(channel);
  const code = typeof error === "string" ? error.toLowerCase() : "";
  const callbackError = error === undefined ? undefined : callbackErrors.includes(code) ? code : "unknown";
  return (
    <Login
      callbackURL={isChannelRelay ? `/api/twitch/channel/${channel}` : "/dashboard"}
      errorCallbackURL={isChannelRelay ? `/login?channel=${channel}` : "/login"}
      callbackError={callbackError}
      providers={configuredSignInProviders}
      devLogin={devLoginEnabled(
        env.NODE_ENV,
        env.DEV_LOGIN,
        env.BETTER_AUTH_URL,
      )}
    />
  );
}
