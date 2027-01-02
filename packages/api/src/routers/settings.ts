import { TRPCError } from "@trpc/server";
import { botIdentity } from "@community-bot/core/bot-name";
import { canAccess, type Subject } from "@community-bot/core/permissions";
import { encrypt } from "@community-bot/db/crypto";
import { disconnectOwnerTwitchConnection, getSettings, updateDiscordApplication, updateSettings, updateTwitchApplication } from "@community-bot/db/settings";
import { getRuntimes } from "@community-bot/db/runtime";
import { z } from "zod";

import { ownerProcedure, protectedProcedure, router } from "../index";
import { requireCapability } from "../access";
import {
  coreInput,
  discordInput,
  presenceInput,
  twitchInput,
} from "../validation";

async function toView(s: Awaited<ReturnType<typeof getSettings>>, access: Subject = { owner: true, grants: [] }) {
  const { owner } = access;
  const twitch = canAccess(access, "dashboard:view", "twitch");
  const discord = canAccess(access, "dashboard:view", "discord");
  const bot = botIdentity(s);
  const runtimes = await getRuntimes();
  return {
    setupComplete: s.setupComplete,
    botName: bot.name,
    botNameSource: s.botNameSource,
    botNames: owner ? bot.names : null,
    commandPrefix: s.commandPrefix,
    channelName: twitch ? s.channelName : null,
    publicPageEnabled: s.publicPageEnabled,
    publicDescription: s.publicDescription,
    twitchAppConfigured: twitch && Boolean(s.twitchClientId && s.twitchClientSecretEnc),
    twitchClientId: owner ? s.twitchClientId : null,
    broadcaster: {
      connected: twitch && Boolean(s.broadcasterTokenEnc),
      login: twitch ? s.broadcasterLogin : null,
    },
    bot: { connected: twitch && Boolean(s.botTokenEnc), login: twitch ? s.botLogin : null },
    twitchEnabled: twitch && s.twitchEnabled,
    twitchMuted: twitch && s.twitchMuted,
    discordConfigured: discord && Boolean(s.discordTokenEnc),
    discordApplicationId: owner ? s.discordApplicationId : null,
    discordGuildId: owner ? s.discordGuildId : null,
    discordOAuthConfigured: discord && Boolean(s.discordClientSecretEnc),
    discordEnabled: discord && s.discordEnabled,
    discordStatus: discord ? s.discordStatus : "online",
    discordActivityType: discord ? s.discordActivityType : "playing",
    discordActivityText: discord ? s.discordActivityText : "",
    discordActivityUrl: discord ? s.discordActivityUrl : null,
    runtimes: owner ? runtimes : runtimes.flatMap(({ service, state, detail, identity, heartbeatAt, stale, metadata }) => {
      if ((service !== "twitch" && service !== "discord") || !canAccess(access, "dashboard:view", service)) return [];
      const { live, title, category, viewers } = metadata;
      return [{ service, state, detail, identity, heartbeatAt, stale, metadata: service === "twitch" ? { live, title, category, viewers } : {} }];
    }),
  };
}

export const settingsRouter = router({
  get: protectedProcedure.query(async ({ ctx }) => toView(await getSettings(), ctx.access)),
  updateCore: ownerProcedure
    .input(coreInput)
    .mutation(async ({ input }) => {
      const { botName, ...preferences } = input;
      return toView(await updateSettings(input.botNameSource === "custom" ? input : preferences));
    }),
  configureTwitch: ownerProcedure
    .input(twitchInput)
    .mutation(async ({ input }) => {
      const s = await getSettings();
      if (!input.clientSecret && !s.twitchClientSecretEnc)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Enter the Twitch client secret.",
        });
      if (input.clientId !== s.twitchClientId && !input.clientSecret)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "A new app needs its client secret.",
        });
      const saved = await updateTwitchApplication(s.twitchClientId, input.clientId, input.clientSecret ? encrypt(input.clientSecret) : undefined);
      if (!saved) throw new TRPCError({ code: "CONFLICT", message: "The Twitch application changed. Reload its settings and try again." });
      return toView(saved);
    }),
  configureDiscord: ownerProcedure
    .input(discordInput.extend({ clientSecret: z.string().trim().min(10).max(200).optional() }))
    .mutation(async ({ input }) => {
      const s = await getSettings();
      const changedApp = input.applicationId !== s.discordApplicationId;
      if (!input.token && (changedApp || !s.discordTokenEnc))
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: changedApp ? "Enter the bot token for this Discord application." : "Enter the bot token.",
        });
      const saved = await updateDiscordApplication(s.discordApplicationId, {
        discordApplicationId: input.applicationId,
        discordGuildId: input.guildId,
        ...(input.token ? { discordBotDisplayName: null, discordTokenEnc: encrypt(input.token) } : {}),
        ...(changedApp ? { discordEnabled: false, discordClientSecretEnc: null } : {}),
        ...(input.clientSecret ? { discordClientSecretEnc: encrypt(input.clientSecret) } : {}),
      });
      if (!saved) throw new TRPCError({ code: "CONFLICT", message: "The Discord application changed. Reload its settings and try again." });
      return toView(saved);
    }),
  updateDiscordPresence: protectedProcedure
    .input(presenceInput)
    .mutation(async ({ input, ctx }) => {
      requireCapability(ctx.access, "presence:manage", "discord");
      return toView(
        await updateSettings({
          discordStatus: input.status,
          discordActivityType: input.activityType,
          discordActivityText: input.activityText,
          discordActivityUrl:
            input.activityType === "streaming" ? input.activityUrl : null,
        }), ctx.access,
      );
    }),
  control: protectedProcedure
    .input(
      z.object({
        service: z.enum(["discord", "twitch"]),
        action: z.enum(["join", "leave", "mute", "unmute"]),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      requireCapability(ctx.access, input.action === "mute" || input.action === "unmute" ? "bot:mute" : "bot:connect", input.service);
      const s = await getSettings();
      if (input.service === "discord") {
        if (input.action === "mute" || input.action === "unmute")
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "Discord only connects and displays presence. Use its status setting.",
          });
        if (
          input.action === "join" &&
          (!s.discordTokenEnc || !s.discordApplicationId || !s.discordGuildId)
        )
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Save Discord credentials first.",
          });
        return toView(
          await updateSettings({ discordEnabled: input.action === "join" }), ctx.access,
        );
      }
      if (
        input.action === "join" &&
        (!s.botTokenEnc ||
          !s.broadcasterTokenEnc ||
          !s.twitchClientId ||
          !s.twitchClientSecretEnc)
      ) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Connect both Twitch accounts first.",
        });
      }
      return toView(
        await updateSettings(
          input.action === "join" || input.action === "leave"
            ? { twitchEnabled: input.action === "join" }
            : { twitchMuted: input.action === "mute" },
        ), ctx.access,
      );
    }),
  disconnectTwitch: ownerProcedure
    .input(z.object({ role: z.enum(["broadcaster", "bot"]) }))
    .mutation(async ({ input, ctx }) => {
      return toView(
        await disconnectOwnerTwitchConnection(ctx.session.user.id, input.role),
      );
    }),
  completeSetup: ownerProcedure.mutation(async () =>
    toView(await updateSettings({ setupComplete: true })),
  ),
});
