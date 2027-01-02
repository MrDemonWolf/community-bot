import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "./index";
import { user, verification } from "./schema/auth";
import { settings } from "./schema/settings";
import { discordAnnouncement, discordGuild, twitchChannel } from "./schema/targets";

export const MAX_SECONDARY_TWITCH_CHANNELS = 9;

export function listTwitchChannels(clientId: string) {
  return db.select().from(twitchChannel)
    .where(eq(twitchChannel.clientId, clientId)).orderBy(asc(twitchChannel.login));
}

export function getTwitchChannel(id: string, clientId: string) {
  return db.query.twitchChannel.findFirst({
    where: and(eq(twitchChannel.id, id), eq(twitchChannel.clientId, clientId)),
  });
}

export async function addTwitchChannel(id: string, login: string, clientId: string) {
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(settings).where(eq(settings.id, "singleton")).for("update");
    if (clientId !== current?.twitchClientId || id === current.broadcasterUserId) return "invalid";
    const channels = await tx.select({ id: twitchChannel.id }).from(twitchChannel)
      .where(eq(twitchChannel.clientId, clientId));
    if (channels.some((channel) => channel.id === id)) return "exists";
    if (channels.length >= MAX_SECONDARY_TWITCH_CHANNELS) return "limit";
    await tx.insert(twitchChannel).values({ id, login, clientId }).onConflictDoUpdate({
      target: twitchChannel.id,
      set: { login, clientId, enabled: false, muted: false, authorizedAt: null, authorizationVersion: sql`gen_random_uuid()` },
    });
    return "added";
  });
}

export async function configureTwitchChannel(id: string, clientId: string, patch: { enabled?: boolean; muted?: boolean }) {
  const [changed] = await db.update(twitchChannel).set(patch).where(
    and(eq(twitchChannel.id, id), eq(twitchChannel.clientId, clientId)),
  ).returning({ id: twitchChannel.id });
  return Boolean(changed);
}

export async function dropTwitchChannel(id: string, clientId: string) {
  const [removed] = await db.delete(twitchChannel)
    .where(and(eq(twitchChannel.id, id), eq(twitchChannel.clientId, clientId)))
    .returning({ id: twitchChannel.id });
  return Boolean(removed);
}

type ChannelAttempt = {
  channelId: string; userId: string; sessionId: string; state: string;
  clientId: string; secretEnc: string;
};
const identifier = (attempt: ChannelAttempt) => `twitch-channel:${attempt.userId}:${attempt.channelId}`;
const savedAttempt = ({ sessionId, state, clientId, secretEnc }: ChannelAttempt, authorizationVersion: string) =>
  JSON.stringify({ sessionId, state, clientId, secretEnc, authorizationVersion });

export async function beginTwitchChannelAuthorization(attempt: ChannelAttempt) {
  return db.transaction(async (tx) => {
    const [account] = await tx.select({ id: user.id }).from(user).where(eq(user.id, attempt.userId)).for("update");
    if (!account) return false;
    const [channel] = await tx.select().from(twitchChannel).where(and(
      eq(twitchChannel.id, attempt.channelId), eq(twitchChannel.clientId, attempt.clientId),
    )).for("update");
    if (!channel) return false;
    await tx.delete(verification).where(eq(verification.identifier, identifier(attempt)));
    await tx.insert(verification).values({
      id: crypto.randomUUID(), identifier: identifier(attempt), value: savedAttempt(attempt, channel.authorizationVersion),
      expiresAt: new Date(Date.now() + 10 * 60_000),
    });
    return true;
  });
}

export async function consumeTwitchChannelAuthorization(attempt: ChannelAttempt, login: string) {
  return db.transaction(async (tx) => {
    const [account] = await tx.select({ id: user.id }).from(user).where(eq(user.id, attempt.userId)).for("update");
    if (!account) return false;
    const [current] = await tx.select().from(settings).where(eq(settings.id, "singleton")).for("update");
    if (current?.twitchClientId !== attempt.clientId || current.twitchClientSecretEnc !== attempt.secretEnc
      || current.broadcasterUserId === attempt.channelId) return false;
    const [channel] = await tx.select().from(twitchChannel).where(and(
      eq(twitchChannel.id, attempt.channelId), eq(twitchChannel.clientId, attempt.clientId),
    )).for("update");
    const [pending] = await tx.select().from(verification).where(eq(verification.identifier, identifier(attempt)));
    if (!channel || !pending || pending.expiresAt <= new Date()
      || pending.value !== savedAttempt(attempt, channel.authorizationVersion)) return false;
    const [changed] = await tx.update(twitchChannel).set({ authorizedAt: new Date(), login }).where(and(
      eq(twitchChannel.id, attempt.channelId), eq(twitchChannel.clientId, attempt.clientId),
    )).returning({ id: twitchChannel.id });
    if (!changed) return false;
    await tx.delete(verification).where(eq(verification.id, pending.id));
    return true;
  });
}

export function listDiscordGuilds(applicationId: string) {
  return db.query.discordGuild.findMany({
    where: eq(discordGuild.applicationId, applicationId), orderBy: asc(discordGuild.name),
  });
}

export function listDiscordAnnouncements(applicationId: string) {
  return db.select({
    guildId: discordAnnouncement.guildId,
    channelId: discordAnnouncement.channelId,
    enabled: discordAnnouncement.enabled,
  }).from(discordAnnouncement).innerJoin(discordGuild, eq(discordGuild.id, discordAnnouncement.guildId))
    .where(eq(discordGuild.applicationId, applicationId));
}

export async function registerDiscordGuild(id: string, name: string, applicationId: string) {
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(settings).where(eq(settings.id, "singleton")).for("update");
    if (current?.discordApplicationId !== applicationId) return false;
    const [previous] = await tx.select().from(discordGuild).where(eq(discordGuild.id, id)).for("update");
    if (previous?.applicationId !== applicationId) {
      // Replacing the application requires a new explicit opt-in for every destination.
      await tx.delete(discordAnnouncement).where(eq(discordAnnouncement.guildId, id));
    }
    await tx.insert(discordGuild).values({ id, name, applicationId, enabled: true }).onConflictDoUpdate({
      target: discordGuild.id,
      set: { name, applicationId, enabled: true },
    });
    return true;
  });
}

export async function configureDiscordGuild(id: string, applicationId: string, enabled: boolean) {
  const [changed] = await db.update(discordGuild).set({ enabled }).where(and(
    eq(discordGuild.id, id), eq(discordGuild.applicationId, applicationId),
  )).returning({ id: discordGuild.id });
  return Boolean(changed);
}

export async function configureDiscordAnnouncement(applicationId: string, guildId: string, channelId: string, enabled: boolean) {
  return db.transaction(async (tx) => {
    const [guild] = await tx.select().from(discordGuild).where(eq(discordGuild.id, guildId)).for("update");
    if (guild?.applicationId !== applicationId || (enabled && !guild.enabled)) return false;
    await tx.insert(discordAnnouncement).values({ guildId, channelId, enabled }).onConflictDoUpdate({
      target: [discordAnnouncement.guildId, discordAnnouncement.channelId], set: { enabled },
    });
    return true;
  });
}
