import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { chatItemKey, twitchChatInput } from "@community-bot/core/twitch-chat";
import { listTwitchChat, removeChatItem, saveChatItem } from "@community-bot/db/twitch-chat";
import { getSettings } from "@community-bot/db/settings";
import { requireCapability } from "../access";
import { protectedProcedure, router } from "../index";

const manage = protectedProcedure.use(({ ctx, next }) => {
  requireCapability(ctx.access, "features:manage", "twitch");
  return next();
});

function changed() {
  return new TRPCError({ code: "CONFLICT", message: "This item changed or was removed. Reopen it to see the latest version." });
}

export const twitchChatRouter = router({
  list: manage.input(z.enum(["command", "timer"])).query(async ({ input }) => {
    const [items, settings] = await Promise.all([listTwitchChat(input), getSettings()]);
    return { items, prefix: settings.commandPrefix };
  }),
  save: manage.input(z.strictObject({ item: twitchChatInput, key: chatItemKey.optional() })).mutation(async ({ input }) => {
    try {
      const saved = await saveChatItem(input.item, input.key);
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
  remove: manage.input(chatItemKey).mutation(async ({ input }) => {
    if (!await removeChatItem(input)) throw changed();
    return { removed: true };
  }),
});
