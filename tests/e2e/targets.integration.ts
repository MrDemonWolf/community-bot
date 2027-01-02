import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { StoredTwitchToken } from "../../packages/db/src/twitch";

assert.equal(process.env.TARGETS_TEST, "true", "Use only against a disposable development database.");
assert.equal(process.env.NODE_ENV, "development");
const ownerEmail = `targets-owner-${randomUUID()}@example.invalid`;
process.env.OWNER_EMAIL = ownerEmail;

const { db } = await import("../../packages/db/src/index");
const { encrypt } = await import("../../packages/db/src/crypto");
const { user, account } = await import("../../packages/db/src/schema/auth");
const { decodeToken, encodeToken, refreshCreatorToken } = await import("../../packages/db/src/twitch");
const { getSettings, updateSettings } = await import("../../packages/db/src/settings");
const { deletePermissionMapping, upsertPermissionMapping, upsertPlatformIdentity } = await import("../../packages/db/src/features");
const { beginTwitchChannelAuthorization, consumeTwitchChannelAuthorization, getTwitchChannel } = await import("../../packages/db/src/targets");
const { appRouter } = await import("../../packages/api/src/routers/index");

const original = await getSettings();
assert.ok(!original.twitchEnabled && !original.discordEnabled, "Stop both workers before running provider fixtures.");

const clientId = "targetsfixture12345";
const secretEnc = encrypt("fixture-twitch-secret");
const applicationId = "813100000000000001";
const anchorGuild = "813100000000000002";
const guildOne = "813100000000000003";
const guildTwo = "813100000000000004";
const guildWithoutBot = "813100000000000005";
const textOne = "813100000000000006";
const textTwo = "813100000000000007";
const voiceOne = "813100000000000008";
const adminRole = "813100000000000009";
const modRole = "813100000000000010";
const channelOne = "813100001";
const channelTwo = "813100002";
const channels = { fixture_targets_one: channelOne, fixture_targets_two: channelTwo } as const;
const actors = {
  admin: { nativeId: "813100000000000011", role: adminRole },
  mod: { nativeId: "813100000000000012", role: modRole },
};
const now = new Date();
const makeUser = (name: string) => ({
  id: randomUUID(), name, email: `${randomUUID()}@example.invalid`, emailVerified: true, image: null,
  createdAt: now, updatedAt: now,
});
const adminUser = makeUser("Targets Admin");
const modUser = makeUser("Targets Mod");
const viewerUser = makeUser("Targets Viewer");
const ownerUser = { ...makeUser("Targets Owner"), email: ownerEmail };
const createCaller = (staffUser: typeof ownerUser) => {
  const session = {
    id: randomUUID(), userId: staffUser.id, token: randomUUID(), expiresAt: new Date(Date.now() + 3_600_000),
    createdAt: now, updatedAt: now, ipAddress: null, userAgent: null,
  };
  return { caller: appRouter.createCaller({ db, session: { user: staffUser, session } }), sessionId: session.id };
};
const { caller: owner } = createCaller(ownerUser);
const { caller: admin } = createCaller(adminUser);
const { caller: mod } = createCaller(modUser);
const { caller: viewer, sessionId: viewerSession } = createCaller(viewerUser);
const mappingIds = [randomUUID(), randomUUID()];
const realFetch = globalThis.fetch;
const fixtureUsers = [ownerUser.id, adminUser.id, modUser.id, viewerUser.id];
let checks = 0;

function check(value: unknown, message: string) {
  assert.ok(value, message);
  checks++;
}

async function reject(operation: () => Promise<unknown>, code: string) {
  await assert.rejects(operation, { code });
  checks++;
}

const collisions = await db.$client.query(
  "SELECT 1 FROM twitch_channel WHERE broadcaster_id = ANY($1::text[]) UNION ALL SELECT 1 FROM discord_guild WHERE guild_id = ANY($2::text[]) UNION ALL SELECT 1 FROM permission_mapping WHERE provider = 'discord' AND source_role_id = ANY($3::text[])",
  [[channelOne, channelTwo], [guildOne, guildTwo, guildWithoutBot], [adminRole, modRole]],
);
if (collisions.rowCount) {
  await db.$client.end();
  throw new Error("The target fixture IDs must be unused.");
}

globalThis.fetch = Object.assign(async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : input);
  const authorization = new Headers(init?.headers).get("Authorization");
  if (url.href === "https://id.twitch.tv/oauth2/token" && init?.method === "POST") {
    assert.ok(init.body instanceof URLSearchParams);
    assert.equal(init.body.get("client_id"), clientId);
    return Response.json({ access_token: "fixture-twitch-app-token" });
  }
  if (url.origin === "https://api.twitch.tv" && url.pathname === "/helix/users") {
    assert.equal(authorization, "Bearer fixture-twitch-app-token");
    const login = url.searchParams.get("login");
    const id = login && Object.hasOwn(channels, login) ? channels[login as keyof typeof channels] : null;
    return Response.json({ data: id ? [{ id, login }] : [] });
  }
  if (url.origin === "https://discord.com") {
    const actor = authorization === "Bearer fixture-target-admin" ? actors.admin
      : authorization === "Bearer fixture-target-mod" ? actors.mod : null;
    if (actor && url.pathname === "/api/v10/users/@me") return Response.json({ id: actor.nativeId });
    if (actor && url.pathname === `/api/v10/users/@me/guilds/${anchorGuild}/member`) return Response.json({ roles: [actor.role] });
    assert.equal(authorization, "Bot fixture-discord-bot-token");
    if (url.pathname === `/api/v10/guilds/${guildWithoutBot}`) return new Response(null, { status: 403 });
    if (url.pathname === `/api/v10/guilds/${guildOne}`) return Response.json({ id: guildOne, name: "Fixture server one" });
    if (url.pathname === `/api/v10/guilds/${guildTwo}`) return Response.json({ id: guildTwo, name: "Fixture server two" });
    if (url.pathname === `/api/v10/guilds/${guildOne}/channels`) return Response.json([
      { id: textOne, type: 0, name: "chat-one" }, { id: voiceOne, type: 2, name: "voice-one" },
    ]);
    if (url.pathname === `/api/v10/guilds/${guildTwo}/channels`) return Response.json([{ id: textTwo, type: 5, name: "chat-two" }]);
  }
  throw new Error("Unexpected provider request in target fixtures");
}, realFetch);

try {
  await updateSettings({ twitchClientId: clientId, twitchClientSecretEnc: secretEnc,
    permissionSyncTwitch: false, permissionSyncDiscord: true, discordApplicationId: applicationId,
    discordClientSecretEnc: encrypt("fixture-discord-app-secret"), discordTokenEnc: encrypt("fixture-discord-bot-token"),
    discordGuildId: anchorGuild,
  });
  await db.insert(user).values([ownerUser, adminUser, modUser, viewerUser]);
  const ownerAccountId = randomUUID();
  await db.insert(account).values({ id: ownerAccountId, providerId: "google", accountId: ownerAccountId, userId: ownerUser.id, updatedAt: now });
  for (const [index, [staff, role, staffUser]] of ([
    [actors.admin, "admin", adminUser], [actors.mod, "moderator", modUser],
  ] as const).entries()) {
    const accessToken = staffUser.id === adminUser.id ? "fixture-target-admin" : "fixture-target-mod";
    await upsertPermissionMapping({ id: mappingIds[index]!, provider: "discord", sourceRoleId: staff.role,
      role, scopes: ["discord", "twitch"],
    });
    const credentials = { clientId: applicationId, accessToken, refreshToken: null,
      obtainmentTimestamp: Date.now(), expiresIn: 3600, scope: ["identify", "guilds.members.read"],
    };
    await upsertPlatformIdentity({ userId: staffUser.id, provider: "discord", providerUserId: staff.nativeId, login: staffUser.name,
      tokenEnc: encodeToken(credentials),
    });
  }

  const addChannel = (login: keyof typeof channels) => owner.targets.addTwitch({ login });
  check((await addChannel("fixture_targets_one")).id === channelOne, "The Owner can add a verified channel");
  await addChannel("fixture_targets_two");
  await reject(() => admin.targets.addTwitch({ login: "fixture_targets_one" }), "FORBIDDEN");
  await reject(() => admin.targets.removeTwitch({ id: channelOne }), "FORBIDDEN");
  await reject(() => viewer.targets.list(), "FORBIDDEN");
  await reject(() => mod.targets.configureTwitch({ id: channelOne, enabled: true, muted: true }), "FORBIDDEN");
  await reject(() => admin.targets.configureTwitch({ id: channelOne, enabled: true }), "PRECONDITION_FAILED");

  const attempt = { channelId: channelOne, userId: viewerUser.id, sessionId: viewerSession, state: randomUUID(), clientId, secretEnc };
  check(await beginTwitchChannelAuthorization(attempt), "A secondary broadcaster can begin consent using a verified personal account");
  check(!await consumeTwitchChannelAuthorization({ ...attempt, clientId: "differentapp12345" }, "fixture_targets_one"), "Consent is bound to the registering application");
  check(!await consumeTwitchChannelAuthorization({ ...attempt, sessionId: randomUUID() }, "fixture_targets_one"), "Consent is bound to the signed-in session");
  check(await consumeTwitchChannelAuthorization(attempt, "fixture_targets_one"), "Valid consent activates channel authorization");
  check(!await consumeTwitchChannelAuthorization(attempt, "fixture_targets_one"), "A consumed authorization cannot be replayed");
  await admin.targets.configureTwitch({ id: channelOne, enabled: true });
  await mod.targets.configureTwitch({ id: channelOne, muted: true });
  const twitchTargets = (await mod.targets.list()).twitch.channels;
  check(twitchTargets.some((target) => target.id === channelOne && target.enabled && target.muted), "Admin can enable and Mod can mute an authorized target");
  check(twitchTargets.some((target) => target.id === channelTwo && !target.enabled && !target.muted), "Control changes affect one channel");

  const command = { kind: "command", name: "testtargets", message: "One channel only", enabled: true, intervalMinutes: null } as const;
  const first = await admin.twitchChat.save({ item: command, channelId: channelOne });
  const second = await admin.twitchChat.save({ item: { ...command, message: "Second channel only" }, channelId: channelTwo });
  check(first.id !== second.id, "Two channels can reuse a command name");
  const oneTarget = await admin.twitchChat.list({ kind: "command", channelId: channelOne });
  check(oneTarget.items.length === 1 && oneTarget.items[0]?.message === command.message, "Channel listings contain only that channel's commands");
  check(!(await admin.twitchChat.list("command")).items.some((item) => item.id === first.id || item.id === second.id), "Legacy primary commands stay separate");
  const key = { id: first.id, version: first.version };
  await reject(() => admin.twitchChat.save({ item: command, channelId: channelOne }), "CONFLICT");
  await reject(() => admin.twitchChat.save({ item: { ...command, message: "Wrong channel" }, channelId: channelTwo, key }), "CONFLICT");
  await reject(() => admin.twitchChat.remove({ ...key, channelId: channelTwo }), "CONFLICT");
  await reject(() => mod.twitchChat.remove({ ...key, channelId: channelOne }), "FORBIDDEN");

  const pending = { ...attempt, state: randomUUID() };
  check(await beginTwitchChannelAuthorization(pending), "A channel can start reauthorization");
  const otherApplication = "replacementapp12345";
  await updateSettings({ twitchClientId: otherApplication });
  check(!await consumeTwitchChannelAuthorization(pending, "fixture_targets_one"), "Changing the application invalidates an in-flight callback");
  check((await owner.targets.list()).twitch.channels.length === 0, "Old application channels are inactive under new credentials");
  await updateSettings({ twitchClientId: clientId });
  check((await owner.targets.removeTwitch({ id: channelOne })).removed, "The Owner can remove a channel");
  await addChannel("fixture_targets_one");
  check(!await consumeTwitchChannelAuthorization(pending, "fixture_targets_one"), "A stale callback cannot authorize a removed and re-added channel");
  check(!(await getTwitchChannel(channelOne, clientId))?.authorizedAt, "A re-added channel starts without a grant");
  check((await owner.twitchChat.list({ kind: "command", channelId: channelOne })).items.length === 0, "Removing a target removes its commands");

  await reject(() => admin.targets.addDiscord({ id: guildOne }), "FORBIDDEN");
  await reject(() => owner.targets.addDiscord({ id: guildWithoutBot }), "BAD_GATEWAY");
  await owner.targets.addDiscord({ id: guildOne });
  await owner.targets.addDiscord({ id: guildTwo });
  const guildChannels = await admin.targets.discordChannels({ id: guildOne });
  check(guildChannels.length === 1 && guildChannels[0]?.id === textOne, "Only eligible text channels in the selected server are listed");
  await reject(() => admin.targets.setAnnouncement({ guildId: guildOne, channelId: voiceOne, enabled: true }), "PRECONDITION_FAILED");
  await reject(() => admin.targets.setAnnouncement({ guildId: guildOne, channelId: textTwo, enabled: true }), "PRECONDITION_FAILED");
  await reject(() => mod.targets.setAnnouncement({ guildId: guildOne, channelId: textOne, enabled: true }), "FORBIDDEN");
  await admin.targets.setAnnouncement({ guildId: guildOne, channelId: textOne, enabled: true });
  await admin.targets.setAnnouncement({ guildId: guildTwo, channelId: textTwo, enabled: true });
  const { guilds } = (await admin.targets.list()).discord;
  check(guilds.some(({ id, announcements }) => id === guildOne && announcements.length === 1 && announcements[0]?.channelId === textOne), "First server keeps its own announcement channel");
  check(guilds.some(({ id, announcements }) => id === guildTwo && announcements.length === 1 && announcements[0]?.channelId === textTwo), "Second server keeps its own announcement channel");
  await reject(() => mod.targets.configureDiscord({ id: guildOne, enabled: false }), "FORBIDDEN");
  await admin.targets.configureDiscord({ id: guildOne, enabled: false });
  await reject(() => admin.targets.setAnnouncement({ guildId: guildOne, channelId: textOne, enabled: true }), "PRECONDITION_FAILED");
  await admin.targets.setAnnouncement({ guildId: guildOne, channelId: textOne, enabled: false });
  check((await admin.targets.list()).discord.guilds.some(({ id, enabled }) => id === guildTwo && enabled), "Pausing a Discord server leaves other servers enabled");

  const previous = { accessToken: "old-fixture-access", refreshToken: "old-fixture-refresh", scope: [], expiresIn: 1, obtainmentTimestamp: 0 };
  const renewed = { ...previous, accessToken: "new-fixture-access", refreshToken: "rotated-fixture-refresh", obtainmentTimestamp: Date.now() };
  const encrypted = encodeToken(previous);
  const creator = { broadcasterUserId: "813100099", broadcasterLogin: "fixture_targets_owner", broadcasterTokenEnc: encrypted };
  await updateSettings(creator);
  const refreshAttempt = { clientId, secretEnc, broadcasterId: creator.broadcasterUserId, expectedToken: encrypted };
  let refreshCalls = 0;
  const refresh = async (token: StoredTwitchToken) => {
    refreshCalls++;
    assert.deepEqual(token, previous);
    await new Promise((resolve) => setTimeout(resolve, 25));
    return renewed;
  };
  const [webToken, workerToken] = await Promise.all([
    refreshCreatorToken(refreshAttempt, refresh), refreshCreatorToken(refreshAttempt, refresh),
  ]);
  check(refreshCalls === 1 && webToken === workerToken && (await getSettings()).broadcasterTokenEnc === webToken,
    "Concurrent creator refreshes make one provider call and share one persisted token");
  assert.deepEqual(decodeToken(webToken), renewed);
  for (const changed of [{ twitchClientId: otherApplication }, { twitchClientSecretEnc: encrypt("replacement-fixture-secret") }, { broadcasterUserId: "813100098" }]) {
    await updateSettings({ twitchClientId: clientId, twitchClientSecretEnc: secretEnc, ...creator, ...changed });
    await assert.rejects(() => refreshCreatorToken(refreshAttempt, refresh), /Creator connection changed/);
    check(refreshCalls === 1, "A stale creator refresh cannot call the provider after the app or broadcaster changes");
  }
} finally {
  globalThis.fetch = realFetch;
  try {
    await db.$client.query("DELETE FROM verification WHERE identifier LIKE $1", [`twitch-channel:${viewerUser.id}:%`]);
    await db.$client.query("DELETE FROM twitch_channel WHERE broadcaster_id = ANY($1::text[])", [[channelOne, channelTwo]]);
    await db.$client.query("DELETE FROM discord_guild WHERE guild_id = ANY($1::text[])", [[guildOne, guildTwo, guildWithoutBot]]);
    for (const id of mappingIds) await deletePermissionMapping(id);
    await db.$client.query('DELETE FROM "user" WHERE id = ANY($1::text[])', [fixtureUsers]);
    const { id: _id, createdAt: _created, updatedAt: _updated, ...restore } = original;
    await updateSettings(restore);
  } finally { await db.$client.end(); }
}

console.log(`Platform target integration checks passed: ${checks}. Provider calls were mocked.`);
