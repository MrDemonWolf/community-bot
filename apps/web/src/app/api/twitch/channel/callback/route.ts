import { auth } from "@community-bot/auth";
import { decrypt } from "@community-bot/db/crypto";
import { getSettings } from "@community-bot/db/settings";
import { consumeTwitchChannelAuthorization } from "@community-bot/db/targets";
import { env } from "@community-bot/env/server";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { validOAuthState } from "@/lib/oauth-state";
import { TWITCH_CHANNEL_CALLBACK, TWITCH_CHANNEL_COOKIE, TWITCH_CHANNEL_SCOPE, twitchChannelId, twitchChannelState } from "@/lib/twitch-channel-oauth";

const oauthToken = z.object({ access_token: z.string().min(1), scope: z.array(z.string()) });
const twitchUser = z.object({
  data: z.array(z.object({ id: twitchChannelId, login: z.string().regex(/^[a-z0-9_]{1,25}$/) })),
});

export async function GET(req: NextRequest) {
  const fail = (message: string, status: number) => {
    const response = new NextResponse(message, { status });
    response.cookies.delete(TWITCH_CHANNEL_COOKIE);
    return response;
  };
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session?.user.emailVerified) return fail("Sign in before authorizing this channel.", 401);
  let cookie: z.infer<typeof twitchChannelState>;
  try {
    cookie = twitchChannelState.parse(JSON.parse(req.cookies.get(TWITCH_CHANNEL_COOKIE)?.value ?? ""));
  } catch {
    return fail("Authorization expired. Open the channel authorization link again.", 400);
  }
  const state = req.nextUrl.searchParams.get("state");
  const code = req.nextUrl.searchParams.get("code");
  if (!state || !code || !validOAuthState(state, cookie.state) || cookie.sessionId !== session.session.id)
    return fail("Invalid or canceled Twitch authorization.", 400);
  const s = await getSettings();
  if (!s.twitchClientId || !s.twitchClientSecretEnc || s.twitchClientId !== cookie.clientId)
    return fail("The Twitch application changed. Start authorization again.", 409);

  try {
    const tokenResponse = await fetch("https://id.twitch.tv/oauth2/token", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({
        client_id: s.twitchClientId, client_secret: decrypt(s.twitchClientSecretEnc),
        code, grant_type: "authorization_code", redirect_uri: env.BETTER_AUTH_URL + TWITCH_CHANNEL_CALLBACK,
      }),
    });
    if (!tokenResponse.ok) return fail("Twitch could not authorize this channel.", 502);
    const token = oauthToken.parse(await tokenResponse.json());
    if (!token.scope.includes(TWITCH_CHANNEL_SCOPE)) return fail("Twitch did not grant channel bot access.", 400);
    const accountResponse = await fetch("https://api.twitch.tv/helix/users", {
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${token.access_token}`, "Client-Id": s.twitchClientId },
    });
    if (!accountResponse.ok) return fail("Twitch could not verify this channel.", 502);
    const { data: [channel] } = twitchUser.parse(await accountResponse.json());
    if (channel?.id !== cookie.channelId) return fail("Authorize using the Twitch account that owns this channel.", 403);
    const saved = await consumeTwitchChannelAuthorization({
      ...cookie, userId: session.user.id, secretEnc: s.twitchClientSecretEnc,
    }, channel.login);
    if (!saved) return fail("The channel or authorization changed. Start again.", 409);
    const response = NextResponse.redirect(new URL("/access?channel=authorized", env.BETTER_AUTH_URL));
    response.cookies.delete(TWITCH_CHANNEL_COOKIE);
    return response;
  } catch {
    return fail("Could not verify the Twitch authorization. Try again.", 502);
  }
}
