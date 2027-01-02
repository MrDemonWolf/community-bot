import { sql } from "drizzle-orm";
import { boolean, check, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const twitchChannel = pgTable("twitch_channel", {
  id: text("broadcaster_id").primaryKey(),
  clientId: text("client_id").notNull(),
  login: text("login").notNull(),
  enabled: boolean("enabled").default(false).notNull(),
  muted: boolean("muted").default(false).notNull(),
  authorizedAt: timestamp("authorized_at", { withTimezone: true }),
  authorizationVersion: uuid("authorization_version").defaultRandom().notNull(),
}, (table) => [
  check("twitch_channel_id", sql`${table.id} ~ '^[0-9]{1,20}$'`),
  check("twitch_channel_login", sql`${table.login} ~ '^[a-z0-9_]{1,25}$'`),
  check("twitch_channel_authorization", sql`NOT ${table.enabled} OR ${table.authorizedAt} IS NOT NULL`),
]);

export const discordGuild = pgTable("discord_guild", {
  id: text("guild_id").primaryKey(),
  applicationId: text("application_id").notNull(),
  name: text("name").notNull(),
  enabled: boolean("enabled").default(false).notNull(),
}, (table) => [
  check("discord_guild_id", sql`${table.id} ~ '^[0-9]{17,20}$'`),
  check("discord_guild_name", sql`char_length(${table.name}) BETWEEN 1 AND 100`),
]);

export const discordAnnouncement = pgTable("discord_announcement", {
  guildId: text("guild_id").notNull().references(() => discordGuild.id, { onDelete: "cascade" }),
  channelId: text("channel_id").notNull(),
  enabled: boolean("enabled").default(false).notNull(),
  lastStreamId: text("last_stream_id"),
}, (table) => [
  primaryKey({ columns: [table.guildId, table.channelId] }),
  check("discord_announcement_channel_id", sql`${table.channelId} ~ '^[0-9]{17,20}$'`),
]);
