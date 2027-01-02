import type { TwitchChatInput } from "@community-bot/core/twitch-chat";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "./index";
import { twitchChat } from "./schema/features";

type Key = Pick<typeof twitchChat.$inferSelect, "id" | "version">;
const current = ({ id, version }: Key) => and(eq(twitchChat.id, id), eq(twitchChat.version, version));
const enabled = (kind: TwitchChatInput["kind"]) => and(eq(twitchChat.kind, kind), eq(twitchChat.enabled, true));
const channel = (id: string | null = null) => id === null ? isNull(twitchChat.channelId) : eq(twitchChat.channelId, id);

export function listTwitchChat(kind: TwitchChatInput["kind"], channelId?: string | null) {
  return db.select().from(twitchChat).where(and(eq(twitchChat.kind, kind), channel(channelId))).orderBy(twitchChat.name);
}

export async function twitchCommandNames() {
  const rows = await db.select({ name: twitchChat.name }).from(twitchChat).where(and(enabled("command"), channel())).orderBy(twitchChat.name);
  return rows.map(({ name }) => name);
}

export async function saveChatItem(item: TwitchChatInput, key?: Key, channelId: string | null = null) {
  // A stale editor must not overwrite another admin’s changes or recreate a deleted item.
  const [saved] = key
    ? await db.update(twitchChat).set({ ...item, version: sql`${twitchChat.version} + 1` })
        .where(and(current(key), eq(twitchChat.kind, item.kind), channel(channelId))).returning()
    : await db.insert(twitchChat).values({ ...item, channelId }).returning();
  return saved;
}

export async function removeChatItem(key: Key, channelId?: string | null) {
  const [removed] = await db.delete(twitchChat).where(and(current(key), channel(channelId))).returning({ id: twitchChat.id });
  return removed;
}
