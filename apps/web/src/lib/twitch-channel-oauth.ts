import { z } from "zod";

export const TWITCH_CHANNEL_COOKIE = "twitch_channel_state";
export const TWITCH_CHANNEL_CALLBACK = "/api/twitch/channel/callback";
export const TWITCH_CHANNEL_SCOPE = "channel:bot";
export const twitchChannelId = z.string().regex(/^\d{1,20}$/);
export const twitchChannelState = z.strictObject({
  channelId: twitchChannelId,
  state: z.string(),
  clientId: z.string(),
  sessionId: z.string(),
});
