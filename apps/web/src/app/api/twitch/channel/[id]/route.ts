import { randomBytes } from "node:crypto";
import { auth } from "@community-bot/auth";
import { getSettings } from "@community-bot/db/settings";
import { beginTwitchChannelAuthorization } from "@community-bot/db/targets";
import { env } from "@community-bot/env/server";
import { NextResponse, type NextRequest } from "next/server";
import { TWITCH_CHANNEL_CALLBACK, TWITCH_CHANNEL_COOKIE, TWITCH_CHANNEL_SCOPE, twitchChannelId } from "@/lib/twitch-channel-oauth";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const target = twitchChannelId.safeParse((await ctx.params).id);
  if (!target.success) return new NextResponse("Invalid Twitch channel.", { status: 400 });
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session?.user.emailVerified) return NextResponse.redirect(new URL(`/login?channel=${target.data}`, env.BETTER_AUTH_URL));
  const s = await getSettings();
  if (!s.twitchClientId || !s.twitchClientSecretEnc || s.broadcasterUserId === target.data)
    return new NextResponse("This secondary Twitch channel is unavailable.", { status: 404 });

  const state = randomBytes(32).toString("hex");
  const cookie = { channelId: target.data, state, clientId: s.twitchClientId, sessionId: session.session.id };
  if (!await beginTwitchChannelAuthorization({ ...cookie, userId: session.user.id, secretEnc: s.twitchClientSecretEnc }))
    return new NextResponse("This secondary Twitch channel is unavailable.", { status: 404 });

  const url = new URL("https://id.twitch.tv/oauth2/authorize");
  url.search = new URLSearchParams({
    client_id: s.twitchClientId,
    redirect_uri: env.BETTER_AUTH_URL + TWITCH_CHANNEL_CALLBACK,
    response_type: "code",
    scope: TWITCH_CHANNEL_SCOPE,
    state,
    force_verify: "true",
  }).toString();
  const response = NextResponse.redirect(url);
  response.cookies.set(TWITCH_CHANNEL_COOKIE, JSON.stringify(cookie), {
    httpOnly: true, sameSite: "lax", secure: env.NODE_ENV === "production", maxAge: 600, path: "/",
  });
  return response;
}
