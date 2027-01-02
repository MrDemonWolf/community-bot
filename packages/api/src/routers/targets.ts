import { canAccess } from "@community-bot/core/permissions";
import { decrypt } from "@community-bot/db/crypto";
import { getSettings } from "@community-bot/db/settings";
import {
  MAX_SECONDARY_TWITCH_CHANNELS, addTwitchChannel, configureDiscordAnnouncement, configureDiscordGuild, configureTwitchChannel,
  dropTwitchChannel, getTwitchChannel, listDiscordAnnouncements, listDiscordGuilds, listTwitchChannels,
  registerDiscordGuild,
} from "@community-bot/db/targets";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { requireCapability } from "../access";
import { ownerProcedure, protectedProcedure, router } from "../index";

const twitchId = z.string().regex(/^\d{1,20}$/);
const twitchLogin = z.string().trim().toLowerCase().regex(/^[a-z0-9_]{1,25}$/);
const snowflake = z.string().regex(/^\d{17,20}$/);
const channel = z.object({ id: snowflake, name: z.string().min(1), type: z.number() });

function unavailable(message: string) {
  return new TRPCError({ code: "PRECONDITION_FAILED", message });
}

async function providerJson<T>(url: string, schema: z.ZodType<T>, options?: RequestInit): Promise<T> {
  try {
    const response = await fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error("Provider request rejected");
    return schema.parse(await response.json());
  } catch {
    throw new TRPCError({ code: "BAD_GATEWAY", message: "Could not verify the destination with the provider. Check your connection." });
  }
}

async function discordGuildChannels(id: string, token: string) {
  const data = await providerJson(`https://discord.com/api/v10/guilds/${id}/channels`, z.array(channel), {
    headers: { Authorization: `Bot ${decrypt(token)}` },
  });
  return data.filter(({ type }) => type === 0 || type === 5)
    .map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

export const targetsRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    const s = await getSettings();
    const twitch = canAccess(ctx.access, "dashboard:view", "twitch");
    const discord = canAccess(ctx.access, "dashboard:view", "discord");
    const [channels, guilds, announcements] = await Promise.all([
      twitch && s.twitchClientId ? listTwitchChannels(s.twitchClientId) : [],
      discord && s.discordApplicationId ? listDiscordGuilds(s.discordApplicationId) : [],
      discord && s.discordApplicationId ? listDiscordAnnouncements(s.discordApplicationId) : [],
    ]);
    return {
      twitch: {
        primary: twitch && s.broadcasterUserId && s.broadcasterLogin
          ? { id: s.broadcasterUserId, login: s.broadcasterLogin } : null,
        channels: channels.filter(({ id }) => id !== s.broadcasterUserId)
          .map(({ id, login, enabled, muted, authorizedAt }) => ({ id, login, enabled, muted, authorized: !!authorizedAt })),
      },
      discord: {
        primaryId: discord ? s.discordGuildId : null,
        guilds: guilds.map(({ id, name, enabled }) => ({
          id, name, enabled,
          announcements: announcements.filter((row) => row.guildId === id).map(({ channelId, enabled }) => ({ channelId, enabled })),
        })),
      },
    };
  }),

  addTwitch: ownerProcedure.input(z.strictObject({ login: twitchLogin })).mutation(async ({ input }) => {
    const s = await getSettings();
    if (!s.twitchClientId || !s.twitchClientSecretEnc) throw unavailable("Save the Twitch application first.");
    const { access_token } = await providerJson("https://id.twitch.tv/oauth2/token", z.object({ access_token: z.string().min(1) }), {
      method: "POST",
      body: new URLSearchParams({
        client_id: s.twitchClientId, client_secret: decrypt(s.twitchClientSecretEnc), grant_type: "client_credentials",
      }),
    });
    const { data: [target] } = await providerJson(
      `https://api.twitch.tv/helix/users?${new URLSearchParams({ login: input.login })}`,
      z.object({ data: z.array(z.object({ id: twitchId, login: twitchLogin })) }),
      { headers: { Authorization: `Bearer ${access_token}`, "Client-Id": s.twitchClientId } },
    );
    if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "Twitch did not return that channel." });
    const result = await addTwitchChannel(target.id, target.login, s.twitchClientId);
    if (result === "invalid") throw unavailable("Choose a secondary channel and verify the Twitch application.");
    if (result === "limit") throw unavailable(`This workspace supports up to ${MAX_SECONDARY_TWITCH_CHANNELS} secondary Twitch channels.`);
    return { id: target.id };
  }),

  configureTwitch: protectedProcedure.input(z.strictObject({
    id: twitchId, enabled: z.boolean().optional(), muted: z.boolean().optional(),
  }).refine(({ enabled, muted }) => enabled !== undefined || muted !== undefined)).mutation(async ({ ctx, input }) => {
    requireCapability(ctx.access, input.enabled === undefined ? "bot:mute" : "features:manage", "twitch");
    const s = await getSettings();
    const target = s.twitchClientId && await getTwitchChannel(input.id, s.twitchClientId);
    if (!s.twitchClientId || !target || target.id === s.broadcasterUserId) throw unavailable("Choose a secondary Twitch channel.");
    if (input.enabled && !target.authorizedAt) throw unavailable("Ask this broadcaster to authorize the bot first.");
    const { id, ...patch } = input;
    try {
      if (await configureTwitchChannel(id, s.twitchClientId, patch)) return { ok: true };
    } catch (error) {
      if (!(error instanceof Error && error.cause && typeof error.cause === "object"
        && "code" in error.cause && error.cause.code === "23514")) throw error;
    }
    throw unavailable("Channel authorization changed. Refresh and try again.");
  }),

  removeTwitch: ownerProcedure.input(z.strictObject({ id: twitchId })).mutation(async ({ input }) => {
    const s = await getSettings();
    if (!s.twitchClientId || input.id === s.broadcasterUserId) throw unavailable("Choose a secondary Twitch channel.");
    return { removed: await dropTwitchChannel(input.id, s.twitchClientId) };
  }),

  addDiscord: ownerProcedure.input(z.strictObject({ id: snowflake })).mutation(async ({ input }) => {
    const s = await getSettings();
    if (!s.discordApplicationId || !s.discordTokenEnc) throw unavailable("Save the Discord application and bot token first.");
    const guild = await providerJson(`https://discord.com/api/v10/guilds/${input.id}`,
      z.object({ id: snowflake, name: z.string().min(1).max(100) }), {
        headers: { Authorization: `Bot ${decrypt(s.discordTokenEnc)}` },
      });
    if (guild.id !== input.id || !await registerDiscordGuild(guild.id, guild.name, s.discordApplicationId))
      throw unavailable("Discord settings changed. Refresh and try again.");
    return { id: guild.id };
  }),

  configureDiscord: protectedProcedure.input(z.strictObject({ id: snowflake, enabled: z.boolean() })).mutation(async ({ ctx, input }) => {
    requireCapability(ctx.access, "features:manage", "discord");
    const s = await getSettings();
    if (!s.discordApplicationId || !await configureDiscordGuild(input.id, s.discordApplicationId, input.enabled))
      throw unavailable("Add the Discord server first.");
    return { ok: true };
  }),

  discordChannels: protectedProcedure.input(z.strictObject({ id: snowflake })).query(async ({ ctx, input }) => {
    requireCapability(ctx.access, "features:manage", "discord");
    const s = await getSettings();
    if (!s.discordApplicationId || !s.discordTokenEnc || !(await listDiscordGuilds(s.discordApplicationId))
      .some(({ id, enabled }) => id === input.id && enabled)) throw unavailable("Add the Discord server first.");
    return discordGuildChannels(input.id, s.discordTokenEnc);
  }),

  setAnnouncement: protectedProcedure.input(z.strictObject({
    guildId: snowflake, channelId: snowflake, enabled: z.boolean(),
  })).mutation(async ({ ctx, input }) => {
    requireCapability(ctx.access, "features:manage", "discord");
    const s = await getSettings();
    if (!s.discordApplicationId || !s.discordTokenEnc || !(await listDiscordGuilds(s.discordApplicationId))
      .some(({ id, enabled }) => id === input.guildId && (enabled || !input.enabled))) throw unavailable("Enable the Discord server first.");
    if (input.enabled && !(await discordGuildChannels(input.guildId, s.discordTokenEnc))
      .some(({ id }) => id === input.channelId)) throw unavailable("Choose a text channel in this Discord server.");
    if (!await configureDiscordAnnouncement(s.discordApplicationId, input.guildId, input.channelId, input.enabled))
      throw unavailable("Discord settings changed. Refresh and try again.");
    return { ok: true };
  }),
});
