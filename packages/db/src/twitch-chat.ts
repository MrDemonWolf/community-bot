import type { TwitchChatInput } from "@community-bot/core/twitch-chat";
import { and, eq, sql } from "drizzle-orm";
import { db } from "./index";
import { twitchChat } from "./schema/features";

type Key = Pick<typeof twitchChat.$inferSelect, "id" | "version">;
const current = ({ id, version }: Key) => and(eq(twitchChat.id, id), eq(twitchChat.version, version));
const enabled = (kind: TwitchChatInput["kind"]) => and(eq(twitchChat.kind, kind), eq(twitchChat.enabled, true));

export function listTwitchChat(kind: TwitchChatInput["kind"]) {
  return db.select().from(twitchChat).where(eq(twitchChat.kind, kind)).orderBy(twitchChat.name);
}

export async function twitchCommandNames() {
  const rows = await db.select({ name: twitchChat.name }).from(twitchChat).where(enabled("command")).orderBy(twitchChat.name);
  return rows.map(({ name }) => name);
}

export function findTwitchCommand(name: string) {
  return db.query.twitchChat.findFirst({ where: and(enabled("command"), eq(twitchChat.name, name)) });
}

export function activeTimers() {
  return db.select().from(twitchChat).where(enabled("timer")).orderBy(twitchChat.name);
}

export async function chatItemStillEnabled(key: Key) {
  return Boolean(await db.query.twitchChat.findFirst({
    columns: { id: true }, where: and(current(key), eq(twitchChat.enabled, true)),
  }));
}

export async function saveChatItem(item: TwitchChatInput, key?: Key) {
  // A stale editor must not overwrite another admin’s changes or recreate a deleted item.
  const [saved] = key
    ? await db.update(twitchChat).set({ ...item, version: sql`${twitchChat.version} + 1` })
        .where(and(current(key), eq(twitchChat.kind, item.kind))).returning()
    : await db.insert(twitchChat).values(item).returning();
  return saved;
}

export async function removeChatItem(key: Key) {
  const [removed] = await db.delete(twitchChat).where(current(key)).returning({ id: twitchChat.id });
  return removed;
}
