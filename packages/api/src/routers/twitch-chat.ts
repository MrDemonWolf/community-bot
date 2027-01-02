import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { chatItemKey, twitchChatInput } from "@community-bot/core/twitch-chat";
import { listTwitchChat, removeChatItem, saveChatItem } from "@community-bot/db/twitch-chat";
import { getSettings } from "@community-bot/db/settings";
import { getTwitchChannel } from "@community-bot/db/targets";
import { requireCapability } from "../access";
import { protectedProcedure, router } from "../index";

const manage = protectedProcedure.use(({ ctx, next }) => {
  requireCapability(ctx.access, "features:manage", "twitch");
  return next();
});

const kind = z.enum(["command", "timer"]);
const channelId = z.string().regex(/^\d{1,20}$/).nullish();

async function checkChannel(id: string | null | undefined) {
  const settings = await getSettings();
  if (id && (id === settings.broadcasterUserId || !settings.twitchClientId || !await getTwitchChannel(id, settings.twitchClientId)))
    throw new TRPCError({ code: "NOT_FOUND", message: "That Twitch channel is no longer configured." });
  return settings;
}

function changed() {
  return new TRPCError({ code: "CONFLICT", message: "This item changed or was removed. Reopen it to see the latest version." });
}

export const twitchChatRouter = router({
  list: manage.input(z.union([kind, z.strictObject({ kind, channelId })])).query(async ({ input }) => {
    const selection = typeof input === "string" ? { kind: input, channelId: null } : input;
    const settings = await checkChannel(selection.channelId);
    const items = await listTwitchChat(selection.kind, selection.channelId);
    return { items, prefix: settings.commandPrefix };
  }),
  save: manage.input(z.strictObject({ item: twitchChatInput, key: chatItemKey.optional(), channelId })).mutation(async ({ input }) => {
    await checkChannel(input.channelId);
    try {
      const saved = await saveChatItem(input.item, input.key, input.channelId ?? null);
      if (!saved) throw changed();
      return saved;
    } catch (error) {
      if (error instanceof TRPCError) throw error;
      if (error instanceof Error && error.cause && typeof error.cause === "object" &&
          "code" in error.cause && error.cause.code === "23505")
        throw new TRPCError({ code: "CONFLICT", message: `A ${input.item.kind} already uses this name. Choose another name.` });
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Couldn’t save this item. Try again.", cause: error });
    }
  }),
  remove: manage.input(chatItemKey.extend({ channelId })).mutation(async ({ input }) => {
    await checkChannel(input.channelId);
    if (!await removeChatItem(input, input.channelId)) throw changed();
    return { removed: true };
  }),
});
