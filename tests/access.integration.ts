import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mock } from "bun:test";

assert.equal(process.env.ACCESS_TEST, "true", "Set ACCESS_TEST=true only against the disposable development database.");
assert.equal(process.env.NODE_ENV, "development");
const ownerEmail = `access-owner-${randomUUID()}@example.invalid`;
process.env.OWNER_EMAIL = ownerEmail;
process.env.DEV_LOGIN = "false";
process.env.GOOGLE_CLIENT_ID = "community-bot-access-test.apps.googleusercontent.com";
process.env.GOOGLE_CLIENT_SECRET = "fixture-google-secret";
process.env.DISCORD_LOGIN_CLIENT_ID = "915500000000000018";
process.env.DISCORD_LOGIN_CLIENT_SECRET = "fixture-discord-login-secret";
process.env.TWITCH_LOGIN_CLIENT_ID = "fixturetwitchlogin";
process.env.TWITCH_LOGIN_CLIENT_SECRET = "fixture-twitch-login-secret";
const { db } = await import("../packages/db/src/index");
const { user, account } = await import("../packages/db/src/schema/auth");
const { permissionMapping } = await import("../packages/db/src/schema/features");
const { runtime } = await import("../packages/db/src/schema/settings");
const { reportRuntime } = await import("../packages/db/src/runtime");
const { auth } = await import("../packages/auth/src/index");
const { getSettings, updateSettings, beginOwnerTwitchConnection, verifyOwnerTwitchConnection, saveTwitchConnection } = await import("../packages/db/src/settings");
const { getPublicChannel } = await import("../packages/db/src/public");
const { getPermissionMappings, upsertPermissionMapping, upsertPlatformIdentity, deletePlatformIdentity, beginPlatformIdentityLink, savePlatformIdentity } = await import("../packages/db/src/features");
const { encrypt } = await import("../packages/db/src/crypto");
const { encodeToken, decodeToken } = await import("../packages/db/src/twitch");
mock.module("@community-bot/twitch", () => ({ getCreatorClient: async (settings: { broadcasterUserId: string; broadcasterTokenEnc: string }) => ({
  userId: settings.broadcasterUserId, auth: { getAccessTokenForUser: async () => decodeToken(settings.broadcasterTokenEnc) },
  api: {}, flush: async () => {},
}) }));
const { resolveAccess } = await import("../packages/api/src/access");
const { canAccess } = await import("../packages/core/src/permissions");
const { appRouter } = await import("../packages/api/src/routers/index");
const original = await getSettings();
const originalMappings = await getPermissionMappings();
const originalRuntimes = await db.select().from(runtime);
const chatIds: string[] = [];
if (original.twitchEnabled || original.discordEnabled) { await db.$client.end(); throw new Error("Stop both workers first."); }
const first = { id: randomUUID(), name: "Access fixture", email: randomUUID() + "@example.invalid", emailVerified: true, image: null, createdAt: new Date(), updatedAt: new Date() };
const second = { ...first, id: randomUUID(), email: randomUUID() + "@example.invalid" };
const googleSubject = randomUUID();
const googleEmail = `google-fixture-${randomUUID()}@example.invalid`;
const viewerEmails = ["discord", "twitch"].map((provider) => `${provider}-viewer-${randomUUID()}@example.invalid`);
const oauthEmails = [ownerEmail, googleEmail, ...viewerEmails];
const ownerFixtureIds: string[] = [];
const viewerProviders = ["discord", "twitch"] as const;
const socialOrigins = { google: "https://accounts.google.com", discord: "https://discord.com", twitch: "https://id.twitch.tv" };
let googleProfile = { id: googleSubject, email: googleEmail };
let viewerProfile = { id: "", email: "", verified: true };
const realFetch = globalThis.fetch;
const realNow = Date.now;
let clock = realNow();
let discordRoles: string[] = [];
let twitchDown = false;
let upstreamCalls = 0;
const token = (accessToken: string, scope: string[] = [], clientId = "fixtureapp12345") => {
  const bundle = { clientId, accessToken, refreshToken: "fixture-refresh", expiresIn: 3600, obtainmentTimestamp: clock, scope };
  return encodeToken(bundle);
};
function check(value: unknown, message: string) { assert.ok(value, message); checks++; }
let checks = 0;

try {
  Date.now = () => clock;
  const jwtAlgorithm = { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" };
  const googleKeys = await crypto.subtle.generateKey(jwtAlgorithm, true, ["sign", "verify"]);
  const googlePublicKey = { ...await crypto.subtle.exportKey("jwk", googleKeys.publicKey), kid: "fixture-google-key", alg: "RS256", use: "sig" };
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input.toString() : input.url);
    if (url.href === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys: [googlePublicKey] });
    if (url.href === "https://oauth2.googleapis.com/token") {
      const issuedAt = Math.floor(clock / 1000);
      const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
      const claims = { iss: "https://accounts.google.com", aud: process.env.GOOGLE_CLIENT_ID, sub: googleProfile.id,
        iat: issuedAt, exp: issuedAt + 600, email: googleProfile.email, email_verified: true, name: "Google fixture",
      };
      const signed = `${encode({ alg: "RS256", kid: googlePublicKey.kid })}.${encode(claims)}`;
      const signature = await crypto.subtle.sign(jwtAlgorithm.name, googleKeys.privateKey, new TextEncoder().encode(signed));
      return Response.json({ access_token: "access-fixture", token_type: "Bearer", expires_in: 3600,
        scope: "openid email profile", id_token: `${signed}.${Buffer.from(signature).toString("base64url")}`,
      });
    }
    if (url.href === "https://discord.com/api/oauth2/token" || url.href === "https://id.twitch.tv/oauth2/token") {
      const provider = url.hostname === "discord.com" ? "discord" : "twitch";
      const scope = provider === "discord" ? "identify email" : ["user:read:email"];
      return Response.json({ access_token: `${provider}-login-token`, refresh_token: `${provider}-login-refresh`, expires_in: 3600, token_type: "Bearer", scope });
    }
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (url.origin === "https://discord.com" && decodeURIComponent(url.pathname) === "/api/users/@me") {
      assert.equal(headers.get("Authorization"), "Bearer discord-login-token");
      return Response.json({ ...viewerProfile, avatar: null, discriminator: "0", username: "discord-viewer" });
    }
    if (url.href === "https://api.twitch.tv/helix/users" && headers.get("Authorization") === "Bearer twitch-login-token") {
      assert.equal(headers.get("Client-Id"), process.env.TWITCH_LOGIN_CLIENT_ID);
      return Response.json({ data: [{ id: viewerProfile.id, login: "twitch_viewer", display_name: "Twitch Viewer",
        profile_image_url: "https://static-cdn.jtvnw.net/jtv_user_pictures/viewer.png", ...(viewerProfile.verified ? { email: viewerProfile.email } : {}),
      }] });
    }
    assert.ok(["api.twitch.tv", "discord.com"].includes(url.hostname), "Unexpected external request blocked");
    upstreamCalls++;
    if (url.hostname === "api.twitch.tv") {
      if (twitchDown) return new Response("", { status: 401 });
      if (url.pathname === "/helix/users") return Response.json({ data: [{ id: headers.get("Authorization")?.includes("identity-two") ? "202" : "101" }] });
      const id = url.searchParams.get("user_id");
      const qualifies = (url.pathname === "/helix/moderation/moderators" && id === "101")
        || ((url.pathname === "/helix/subscriptions" || url.pathname === "/helix/channels/vips") && id === "202");
      return Response.json({ data: qualifies ? [{ user_id: id }] : [] });
    }
    if (url.pathname === "/api/v10/users/@me") return Response.json({ id: "404" });
    assert.ok(url.pathname.endsWith("/member"), `Unexpected Discord request blocked at ${url.pathname}`);
    return Response.json({ roles: discordRoles, pending: false });
  }) as typeof fetch;
  await db.insert(user).values([first, second]);
  await db.delete(permissionMapping);
  await updateSettings({ twitchEnabled: false, discordEnabled: false, permissionSyncTwitch: true, permissionSyncDiscord: true,
    twitchClientId: "fixtureapp12345", twitchClientSecretEnc: encrypt("fixture-secret"), broadcasterUserId: "999", broadcasterLogin: "fixturecreator", channelName: "fixturecreator",
    broadcasterTokenEnc: token("fixture-creator", ["moderation:read", "channel:read:vips", "channel:read:subscriptions"]),
    discordApplicationId: "123456789012345678", discordClientSecretEnc: encrypt("fixture-discord-secret"),
    discordGuildId: "234567890123456789", twitchLeadModeratorIds: [],
    discordStatus: "idle", discordActivityType: "streaming", discordActivityText: "Discord fixture presence",
    discordActivityUrl: "https://www.twitch.tv/fixturecreator" });
  const modMapping = await upsertPermissionMapping({ id: randomUUID(), provider: "twitch", sourceRoleId: "moderator", role: "moderator", scopes: ["twitch"] });
  await upsertPermissionMapping({ id: randomUUID(), provider: "twitch", sourceRoleId: "lead_moderator", role: "lead_moderator", scopes: ["twitch"] });
  await upsertPermissionMapping({ id: randomUUID(), provider: "twitch", sourceRoleId: "subscriber", role: "subscriber", scopes: ["twitch"] });
  await upsertPermissionMapping({ id: randomUUID(), provider: "twitch", sourceRoleId: "subscriber", role: "admin", scopes: ["twitch"] });
  await upsertPermissionMapping({ id: randomUUID(), provider: "twitch", sourceRoleId: "vip", role: "lead_moderator", scopes: ["discord"] });
  await upsertPermissionMapping({ id: randomUUID(), provider: "discord", sourceRoleId: "345678901234567890", role: "admin", scopes: ["discord"] });
  await upsertPlatformIdentity({ userId: first.id, provider: "twitch", providerUserId: "101", login: "fixture-mod", tokenEnc: token("identity-one") });
  await upsertPlatformIdentity({ userId: first.id, provider: "discord", providerUserId: "404", login: "fixture-discord", tokenEnc: token("identity-discord", ["identify", "guilds.members.read"], "123456789012345678") });
  await upsertPlatformIdentity({ userId: second.id, provider: "twitch", providerUserId: "202", login: "fixture-sub", tokenEnc: token("identity-two") });
  const mod = await resolveAccess(first);
  check(canAccess(mod, "dashboard:view") && canAccess(mod, "bot:mute", "twitch"), "Native moderator mapping grants Twitch dashboard and mute");
  check(!canAccess(mod, "bot:connect", "twitch") && !canAccess(mod, "presence:manage", "discord"), "Moderator cannot join or cross platform");
  const calls = upstreamCalls;
  await resolveAccess(first);
  check(calls === upstreamCalls, "Fresh permission evidence is cached");
  const session = { id: randomUUID(), token: "fixture-session", userId: first.id, expiresAt: new Date(clock + 3600000), createdAt: new Date(), updatedAt: new Date(), ipAddress: null, userAgent: null };
  const caller = appRouter.createCaller({ db, session: { session, user: first } });
  const authRequest = (path: string, body: object, cookie?: string) => {
    const url = new URL(`/api/auth${path}`, process.env.BETTER_AUTH_URL);
    return new Request(url, { method: "POST", headers: { "Content-Type": "application/json", Origin: url.origin, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  };
  for (const path of ["/refresh-token", "/get-access-token", "/link-social", "/unlink-account"]) {
    const response = await auth.handler(authRequest(path, { providerId: "google" }));
    check(response.status === 404, `Unused auth route ${path} is disabled`);
  }
  for (const provider of ["google", ...viewerProviders] as const) {
    const directSignIn = await auth.handler(authRequest("/sign-in/social", { provider, idToken: { token: "fixture" } }));
    check(directSignIn.status === 404 && !directSignIn.headers.has("set-cookie"), `Direct ${provider} ID-token sign-in cannot create a browser session`);
  }
  for (const provider of viewerProviders) {
    const customPermissions = await auth.handler(authRequest("/sign-in/social", { provider, scopes: ["fixture-open-ended-scope"], additionalParams: { prompt: "none" } }));
    check(customPermissions.status === 400 && !customPermissions.headers.has("set-cookie"), `${provider} Viewer login rejects caller-supplied permissions and authorization parameters`);
  }
  const responseCookies = (response: Response) => response.headers.getSetCookie().map((cookie) => cookie.split(";", 1)[0]).join("; ");
  const socialSignIn = async (provider: keyof typeof socialOrigins) => {
    const begin = await auth.handler(authRequest("/sign-in/social", { provider, callbackURL: "/dashboard" }));
    const { url } = await begin.json() as { url: string };
    const consent = new URL(url);
    assert.equal(consent.origin, socialOrigins[provider]);
    if (provider === "google") assert.equal(consent.searchParams.get("code_challenge_method"), "S256");
    if (provider === "discord") assert.equal(consent.searchParams.get("prompt"), "consent");
    if (provider === "twitch") assert.ok(consent.searchParams.get("scope")?.split(" ").includes("user:read:email"));
    const callback = new URL(`/api/auth/callback/${provider}`, process.env.BETTER_AUTH_URL);
    assert.equal(consent.searchParams.get("redirect_uri"), callback.href);
    const state = consent.searchParams.get("state");
    assert.ok(state);
    callback.search = new URLSearchParams({ state, code: `${provider}-fixture-code` }).toString();
    const result = await auth.handler(new Request(callback, { headers: { cookie: responseCookies(begin) } }));
    const location = new URL(result.headers.get("location")!, callback.origin);
    const cookie = responseCookies(result);
    const signedIn = await auth.api.getSession({ headers: new Headers({ cookie }) });
    return { cookie, location, signedIn };
  };
  const googleLogin = await socialSignIn("google");
  const returningLogin = await socialSignIn("google");
  check(googleLogin.location.pathname === "/dashboard" && googleLogin.signedIn?.user.email === googleEmail && googleLogin.signedIn.user.emailVerified, "Verified Google callback creates a usable session and restores the requested redirect");
  check(googleLogin.signedIn?.user.id === returningLogin.signedIn?.user.id, "Returning Google sign-in keeps the account attached to the original user");
  const savedGoogle = await db.$client.query("SELECT id_token, access_token FROM account WHERE provider_id = 'google' AND account_id = $1", [googleSubject]);
  const savedToken = savedGoogle.rows[0]?.access_token;
  check(savedGoogle.rowCount === 1 && savedGoogle.rows[0].id_token === null && typeof savedToken === "string" && savedToken.length > 0 && savedToken !== "access-fixture", "The Google callback stores one account with an encrypted access token and no ID token");
  const signedOut = await auth.handler(authRequest("/sign-out", {}, returningLogin.cookie));
  check(signedOut.status === 200 && !await auth.api.getSession({ headers: new Headers({ cookie: returningLogin.cookie }) }), "Sign-out revokes the persisted session");

  for (const [index, provider] of viewerProviders.entries()) {
    const id = provider === "discord" ? "404" : "101";
    const viewerEmail = viewerEmails[index]!;
    const denyViewerSignIn = async (profile: typeof viewerProfile, reason: string) => {
      viewerProfile = profile;
      const blocked = await socialSignIn(provider);
      check(!blocked.signedIn && blocked.location.searchParams.has("error"), `${provider} sign-in rejects ${reason}`);
    };
    await denyViewerSignIn({ id, email: ownerEmail.toUpperCase(), verified: true }, "the reserved Owner address before Google claims it");
    await denyViewerSignIn({ id, email: googleEmail, verified: true }, "the email of an existing Google account");
    await denyViewerSignIn({ id, email: viewerEmail, verified: false }, "an unverified or missing email on first sign-in");
    if (provider === "twitch") await denyViewerSignIn({ id, email: "invalid email", verified: true }, "an invalid platform email");
    const provisional = await db.$client.query("SELECT 1 FROM account WHERE provider_id = $1 AND account_id = $2", [provider, id]);
    check(!provisional.rowCount, `${provider} rejected sign-ins create no account binding`);

    viewerProfile = { id, email: viewerEmail, verified: true };
    const claimed = await socialSignIn(provider);
    const renewed = await socialSignIn(provider);
    assert.ok(claimed.signedIn && renewed.signedIn, `${provider} should create and refresh a verified viewer route`);
    check(claimed.location.pathname === "/dashboard" && claimed.signedIn.user.emailVerified && claimed.signedIn.user.email === viewerEmail && claimed.signedIn.user.id === renewed.signedIn.user.id, `${provider} verified sign-ins stay bound to one Viewer account`);
    const binding = await db.$client.query("SELECT access_token, refresh_token, id_token FROM account WHERE provider_id = $1 AND account_id = $2 AND user_id = $3", [provider, id, claimed.signedIn.user.id]);
    check(binding.rowCount === 1 && Object.values(binding.rows[0]).every((value) => value === null), `${provider} login does not retain provider tokens`);
    const viewerCaller = appRouter.createCaller({ db, session: claimed.signedIn });
    const access = await viewerCaller.access.me();
    check(!access.owner && !access.identities[provider].linked && !canAccess(access, "dashboard:view"), `${provider} sign-in creates no implicit staff link even for a previously linked platform ID`);
    check((await viewerCaller.profile.get()).name === claimed.signedIn.user.name, `${provider} Viewer can access their own profile`);
    await assert.rejects(() => viewerCaller.settings.get(), { code: "FORBIDDEN" }); checks++;
    await assert.rejects(() => viewerCaller.access.config(), { code: "FORBIDDEN" }); checks++;
    await denyViewerSignIn({ id, email: viewerEmail, verified: false }, "an email that is no longer verified on a returning sign-in");
    await denyViewerSignIn({ id, email: ownerEmail, verified: true }, "a returning viewer changing to the reserved Owner address");
    const signedOutViewer = await auth.handler(authRequest("/sign-out", {}, renewed.cookie));
    check(signedOutViewer.status === 200 && !await auth.api.getSession({ headers: new Headers({ cookie: renewed.cookie }) }), `${provider} sign-out revokes its session`);
  }

  const previouslyRegistered = { ...first, id: randomUUID(), email: ownerEmail };
  const previouslyRegisteredAccount = randomUUID();
  await db.insert(user).values(previouslyRegistered);
  await db.insert(account).values({ id: previouslyRegisteredAccount, providerId: "discord", accountId: previouslyRegisteredAccount, userId: previouslyRegistered.id, updatedAt: new Date() });
  const preexistingCaller = appRouter.createCaller({ db, session: { session: { ...session, userId: previouslyRegistered.id }, user: previouslyRegistered } });
  check(!(await preexistingCaller.access.me()).owner, "An existing account whose email later becomes reserved cannot gain Owner access without Google");
  await assert.rejects(() => preexistingCaller.access.config(), { code: "FORBIDDEN" }); checks++;
  await db.$client.query('DELETE FROM "user" WHERE id = $1', [previouslyRegistered.id]);

  googleProfile = { id: randomUUID(), email: ownerEmail };
  const googleOwner = await socialSignIn("google");
  assert.ok(googleOwner.signedIn && googleOwner.signedIn.user.email === ownerEmail, "Google can claim the configured Owner address");
  const ownerSession = googleOwner.signedIn.session;
  ownerFixtureIds.push(googleOwner.signedIn.user.id);
  const ownerCaller = appRouter.createCaller({ db, session: googleOwner.signedIn });
  check((await ownerCaller.access.me()).owner, "The persisted Google account can use Owner controls");
  googleProfile = { ...googleProfile, email: googleEmail };
  const changedGoogleEmail = await socialSignIn("google");
  check(!changedGoogleEmail.signedIn && changedGoogleEmail.location.searchParams.has("error"), "Returning Google subject must still use the configured Owner email");
  await reportRuntime("discord", { state: "stopped", metadata: { guildId: "234567890123456789", sessionStartLimit: { total: 1000 } } });
  await reportRuntime("twitch", { state: "stopped", metadata: { live: true, title: "Access fixture stream", transport: "test-internal" } });
  await assert.rejects(() => caller.twitchChat.list("command"), { code: "FORBIDDEN" }); checks++;
  await assert.rejects(() => caller.settings.control({ service: "twitch", action: "join" }), (error: unknown) => (error as { code?: string }).code === "FORBIDDEN"); checks++;
  await assert.rejects(() => caller.settings.configureTwitch({ clientId: "fixtureapp12345", clientSecret: "fixture-secret" }), (error: unknown) => (error as { code?: string }).code === "FORBIDDEN"); checks++;
  await assert.rejects(() => caller.settings.updateDiscordPresence({ status: "online", activityType: "watching", activityText: "fixture" }), (error: unknown) => (error as { code?: string }).code === "FORBIDDEN"); checks++;
  await assert.rejects(() => caller.features.update({ featureId: "uptime", platform: "twitch", enabled: false, config: { cooldownSeconds: 3 } }), (error: unknown) => (error as { code?: string }).code === "FORBIDDEN"); checks++;
  const view = await caller.settings.get();
  check(view.botNames === null, "Staff cannot inspect unused bot names");
  check(view.runtimes.length === 1 && view.runtimes[0]?.service === "twitch", "Twitch-only moderators cannot see Discord worker status");
  check(view.runtimes[0]?.metadata.title === "Access fixture stream" && !Object.hasOwn(view.runtimes[0].metadata, "transport"), "Staff receive the display metadata their platform cards need");
  check((await caller.features.list()).every((feature) => feature.platform === "twitch"), "Mods see feature settings only on their platforms");
  await assert.rejects(() => caller.access.moderatorMappings(), { code: "FORBIDDEN" }); checks++;
  await assert.rejects(() => caller.settings.updateCore({ botNameSource: "auto", commandPrefix: "!", publicPageEnabled: false, publicDescription: "" }), (error: unknown) => (error as { code?: string }).code === "FORBIDDEN"); checks++;
  check(view.twitchClientId === null && view.discordApplicationId === null && view.discordGuildId === null, "Staff settings projection hides app and guild identifiers");
  check(
    view.broadcaster.login === "fixturecreator" && !view.discordOAuthConfigured &&
      view.discordStatus !== "idle" && view.discordActivityText === "" && view.discordActivityUrl === null,
    "Twitch-only staff see their broadcaster and cannot read Discord connection or presence settings",
  );
  discordRoles = ["345678901234567890"];
  clock += 61000;
  const combined = await resolveAccess(first);
  check(canAccess(combined, "presence:manage", "discord") && !canAccess(combined, "features:manage", "twitch"), "Mapped Discord Admin remains scoped while Twitch Moderator persists");
  check(!canAccess(combined, "integrations:manage", "discord") && !canAccess(combined, "workspace:manage", "twitch"), "Staff Admin cannot access owner settings");
  const command = { kind: "command" as const, name: "test" + first.id.slice(0, 8), message: "Unlisted reply", enabled: true, intervalMinutes: null };
  await assert.rejects(() => caller.twitchChat.save({ item: command }), { code: "FORBIDDEN" }); checks++;
  await assert.rejects(() => caller.twitchChat.remove({ id: first.id, version: 1 }), { code: "FORBIDDEN" }); checks++;
  await assert.rejects(() => caller.features.update({ featureId: "uptime", platform: "twitch", enabled: false, config: { cooldownSeconds: 3 } }), (error: unknown) => (error as { code?: string }).code === "FORBIDDEN"); checks++;
  await assert.rejects(() => ownerCaller.access.saveMapping({ provider: "twitch", sourceRoleId: "vip", role: "admin", scopes: ["twitch"] }), { code: "BAD_REQUEST" }); checks++;
  await assert.rejects(() => ownerCaller.access.saveMapping({ provider: "twitch", sourceRoleId: "subscriber", role: "moderator", scopes: ["discord"] }), { code: "BAD_REQUEST" }); checks++;
  const discordRuntime = (await ownerCaller.settings.get()).runtimes.find((row) => row.service === "discord");
  check(discordRuntime?.metadata.guildId === "234567890123456789", "The creator can see complete runtime diagnostics");
  check((await caller.settings.get()).runtimes.find((row) => row.service === "discord")?.metadata.guildId === undefined, "Discord Admins receive sanitized runtime diagnostics");
  await assert.rejects(() => ownerCaller.access.configure({ permissionSyncDiscord: true, permissionSyncTwitch: true, twitchLeadModeratorIds: ["123456789012345678901"] }), { code: "BAD_REQUEST" }); checks++;
  const discordMod = { provider: "discord", sourceRoleId: "456789012345678901", role: "moderator", scopes: ["discord"] } satisfies Parameters<typeof caller.access.saveMapping>[0];
  const localMod = await caller.access.saveMapping(discordMod);
  check((await caller.access.moderatorMappings()).some((row) => row.id === localMod.id), "Discord Admins can grant scoped Discord Mod access");
  await caller.access.deleteMapping({ id: localMod.id });
  check(!(await caller.access.moderatorMappings()).some((row) => row.id === localMod.id), "Discord Admins can remove their local Mod mappings");
  await assert.rejects(() => caller.access.saveMapping({ ...discordMod, role: "admin" }), { code: "FORBIDDEN" }); checks++;
  await assert.rejects(() => caller.access.saveMapping({ provider: "twitch", sourceRoleId: "moderator", role: "moderator", scopes: ["twitch"] }), { code: "FORBIDDEN" }); checks++;
  const crossPlatformMod = await ownerCaller.access.saveMapping({ ...discordMod, scopes: ["discord", "twitch"] });
  await assert.rejects(() => caller.access.saveMapping(discordMod), { code: "FORBIDDEN" }); checks++;
  await assert.rejects(() => caller.access.deleteMapping({ id: crossPlatformMod.id }), { code: "FORBIDDEN" }); checks++;
  check((await ownerCaller.access.config()).mappings.find((row) => row.id === crossPlatformMod.id)?.scopes.length === 2, "Admin requests cannot replace or delete broader Owner mappings");
  await ownerCaller.access.deleteMapping({ id: crossPlatformMod.id });
  await assert.rejects(() => ownerCaller.features.update({ featureId: "presence", platform: "twitch", enabled: true, config: {} }), (error: unknown) => (error as { code?: string }).code === "FORBIDDEN"); checks++;
  await assert.rejects(() => ownerCaller.features.update({ featureId: "channel-points", platform: "discord", enabled: false, config: {} }), (error: unknown) => (error as { code?: string }).code === "FORBIDDEN"); checks++;
  await assert.rejects(() => ownerCaller.features.update({ featureId: "uptime", platform: "twitch", enabled: true, config: { cooldownSeconds: 0 } }), (error: unknown) => (error as { code?: string }).code === "BAD_REQUEST"); checks++;
  await updateSettings({ twitchLeadModeratorIds: ["101"] });
  check(canAccess(await resolveAccess(first), "bot:connect", "twitch"), "Owner lead list elevates only a currently verified moderator");
  check(!canAccess(await resolveAccess(first), "moderators:manage", "twitch"), "Legacy lead role does not become Admin automatically");
  await assert.rejects(() => caller.twitchChat.list("timer"), { code: "FORBIDDEN" }); checks++;
  const admin = await upsertPermissionMapping({ id: randomUUID(), provider: "twitch", sourceRoleId: "moderator", role: "admin", scopes: ["twitch"] });
  check(admin, "Twitch Admin mapping saved");
  await assert.rejects(() => caller.access.saveMapping({ provider: "twitch", sourceRoleId: "vip", role: "moderator", scopes: ["twitch"] }), { code: "BAD_REQUEST" }); checks++;
  const draft = await caller.twitchChat.save({ item: { ...command, enabled: false } });
  chatIds.push(draft.id);
  check((await caller.twitchChat.list("command")).items.some((item) => item.id === draft.id), "A mapped Twitch admin can manage drafts");
  await assert.rejects(() => caller.access.deleteMapping({ id: admin!.id }), { code: "FORBIDDEN" }); checks++;
  await db.$client.query("DELETE FROM permission_mapping WHERE id = $1", [admin!.id]);
  await assert.rejects(() => caller.twitchChat.remove({ id: draft.id, version: draft.version }), { code: "FORBIDDEN" }); checks++;
  await ownerCaller.twitchChat.remove({ id: draft.id, version: draft.version });
  const subscriber = await resolveAccess(second);
  check(canAccess(subscriber, "command:subscriber", "twitch") && !canAccess(subscriber, "dashboard:view"), "Legacy subscriber-to-Admin and VIP-to-Lead mappings grant no staff access");
  const subCaller = appRouter.createCaller({ db, session: { session: { ...session, userId: second.id }, user: second } });
  await assert.rejects(() => subCaller.settings.get(), (error: unknown) => (error as { code?: string }).code === "FORBIDDEN"); checks++;
  await assert.rejects(() => subCaller.features.list(), { code: "FORBIDDEN" }); checks++;
  await assert.rejects(() => subCaller.access.moderatorMappings(), { code: "FORBIDDEN" }); checks++;
  check((await subCaller.access.me()).identities.twitch.linked, "Subscriber may inspect its own linked access");
  check((await subCaller.profile.get()).name === second.name, "Verified Viewers can use their own profile without workspace permissions");
  twitchDown = true; clock += 61000;
  const revoked = await resolveAccess(first);
  check(!canAccess(revoked, "bot:mute", "twitch") && canAccess(revoked, "presence:manage", "discord"), "Revoked Twitch identity fails closed while verified Discord grant survives");
  const discordOnly = await caller.settings.get();
  check(
    discordOnly.discordOAuthConfigured && discordOnly.discordActivityText === "Discord fixture presence" &&
      !discordOnly.twitchAppConfigured && !discordOnly.broadcaster.connected && discordOnly.broadcaster.login === null &&
      discordOnly.channelName === null,
    "Discord-only staff see their presence and cannot read Twitch connection settings",
  );
  await deletePlatformIdentity(first.id, "discord");
  check(!canAccess(await resolveAccess(first), "presence:manage", "discord"), "Unlink invalidates cached access immediately");
  twitchDown = false;
  await updateSettings({ permissionSyncTwitch: false });
  check(!canAccess(await resolveAccess(first), "dashboard:view"), "Disabling sync removes grants from existing sessions");
  await updateSettings({ permissionSyncTwitch: true, twitchLeadModeratorIds: [] });
  await db.$client.query('DELETE FROM permission_mapping WHERE id = $1', [modMapping.id]);
  check(!canAccess(await resolveAccess(first), "bot:mute", "twitch"), "Deleting a mapping invalidates its grants immediately");
  const app = await getSettings();
  const expected = { provider: "twitch" as const, clientId: app.twitchClientId!, clientSecretEnc: app.twitchClientSecretEnc! };
  const linked = { userId: first.id, provider: "twitch" as const, providerUserId: "101", login: "fixture-mod", tokenEnc: token("identity-one") };
  await beginPlatformIdentityLink(first.id, "twitch", "nonce-a");
  await deletePlatformIdentity(first.id, "twitch");
  check(!await savePlatformIdentity({ ...expected, linkState: "nonce-a" }, linked), "Unlink invalidates pending OAuth callback");
  await beginPlatformIdentityLink(first.id, "twitch", "nonce-b");
  check(Boolean(await savePlatformIdentity({ ...expected, linkState: "nonce-b" }, linked)), "Current OAuth nonce saves verified identity");
  check(!await savePlatformIdentity({ ...expected, linkState: "nonce-b" }, linked), "Successful OAuth nonce cannot replay");
  await beginPlatformIdentityLink(first.id, "twitch", "nonce-c");
  await beginPlatformIdentityLink(first.id, "twitch", "nonce-d");
  check(!await savePlatformIdentity({ ...expected, linkState: "nonce-c" }, linked), "New OAuth attempt invalidates previous nonce");
  const discordToken = encrypt("fixture-discord-bot");
  await updateSettings({ botName: "Private draft", botNameSource: "auto", discordTokenEnc: discordToken, discordEnabled: true, discordBotDisplayName: "ServerHelper",
    botUserId: null, botLogin: null, botTokenEnc: null, twitchBotDisplayName: null });
  check((await ownerCaller.settings.get()).botName === "ServerHelper", "Automatic naming uses the worker's Discord name");
  await ownerCaller.settings.control({ service: "discord", action: "leave" });
  check((await ownerCaller.settings.get()).botName === "ServerHelper", "Pausing Discord preserves its verified name");
  const preferences = { commandPrefix: "!", publicPageEnabled: true, publicDescription: "" };
  const custom = await ownerCaller.settings.updateCore({ ...preferences, botNameSource: "custom", botName: "  Private draft  " });
  check(custom.botName === "Private draft", "Saving a custom name trims whitespace");
  const automatic = await ownerCaller.settings.updateCore({ ...preferences, botNameSource: "auto", botName: "Ignored" });
  check(automatic.botName === "ServerHelper" && automatic.botNames?.custom === "Private draft", "Automatic ignores stale form values and keeps the custom name");
  const visitor = await getPublicChannel();
  check(visitor?.botName === "ServerHelper" && !JSON.stringify(visitor).includes("Private draft"), "The public page receives only the selected name");
  await assert.rejects(() => ownerCaller.twitchChat.save({ item: { ...command, name: "UPTIME" } }), { code: "BAD_REQUEST" }); checks++;
  const saved = await ownerCaller.twitchChat.save({ item: command });
  chatIds.push(saved.id);
  const key = { id: saved.id, version: saved.version };
  await assert.rejects(() => ownerCaller.twitchChat.save({ item: { ...command, name: command.name.toUpperCase() } }), { code: "CONFLICT" }); checks++;
  const timer = await ownerCaller.twitchChat.save({ item: { ...command, kind: "timer", name: "Private timer " + first.id, intervalMinutes: 5 } });
  chatIds.push(timer.id);
  check((await ownerCaller.twitchChat.list("timer")).items.some((item) => item.id === timer.id && item.enabled), "Saved timers remain enabled after reload");
  check((await ownerCaller.twitchChat.list("command")).items.find((item) => item.id === saved.id)?.message === command.message, "A saved command reply remains available after reload");
  const published = await getPublicChannel();
  check(published?.commands.some((entry) => entry.command === "!" + command.name), "The public directory includes active commands");
  check(!JSON.stringify(published).includes(command.message) && !JSON.stringify(published).includes(timer.name), "Public output excludes stored replies and timers");
  check((await ownerCaller.features.commandReference()).custom.includes(command.name), "Overview lists the active name");
  const paused = await ownerCaller.twitchChat.save({ key, item: { ...command, enabled: false } });
  check(!(await ownerCaller.features.commandReference()).custom.includes(command.name), "Pausing removes the command from the active reference");
  check(!JSON.stringify(await getPublicChannel()).includes(command.name), "Paused commands stay private");
  await assert.rejects(() => ownerCaller.twitchChat.save({ key, item: command }), { code: "CONFLICT" }); checks++;
  await assert.rejects(() => ownerCaller.twitchChat.remove(key), { code: "CONFLICT" }); checks++;
  await ownerCaller.twitchChat.remove({ id: paused.id, version: paused.version });
  await ownerCaller.twitchChat.remove({ id: timer.id, version: timer.version });
  check(!(await ownerCaller.twitchChat.list("timer")).items.some((item) => item.id === timer.id), "Deleted timers remain absent after reload");
  const broadcaster = { broadcasterUserId: "999", broadcasterLogin: "fixturecreator",
    broadcasterTokenEnc: token("fixture-creator"), channelName: "fixturecreator", twitchEnabled: false,
  };
  const originalBroadcasterAttempt = { userId: ownerSession.userId, sessionId: ownerSession.id, role: "broadcaster", state: "same-broadcaster" } as const;
  await beginOwnerTwitchConnection(originalBroadcasterAttempt, app.twitchClientId!, app.twitchClientSecretEnc!);
  check(await saveTwitchConnection(app.twitchClientId!, app.twitchClientSecretEnc!, broadcaster, originalBroadcasterAttempt), "Current broadcaster can reauthorize");
  check((await getSettings()).permissionSyncTwitch, "Reauthorizing the same broadcaster preserves role checks");
  const newBroadcasterAttempt = { ...originalBroadcasterAttempt, state: "other-broadcaster" };
  await beginOwnerTwitchConnection(newBroadcasterAttempt, app.twitchClientId!, app.twitchClientSecretEnc!);
  check(await saveTwitchConnection(app.twitchClientId!, app.twitchClientSecretEnc!, { ...broadcaster, broadcasterUserId: "998" }, newBroadcasterAttempt), "A different primary broadcaster can authorize");
  check(!(await getSettings()).permissionSyncTwitch && (await resolveAccess(second)).sync.twitch.state === "disabled", "Changing primary broadcasters turns off Twitch role checks and removes cached access");
  await updateSettings({ ...broadcaster, permissionSyncTwitch: true });
  for (const role of ["bot", "broadcaster"] as const) {
    const attempt = { userId: ownerSession.userId, sessionId: ownerSession.id, role, state: role + ":owner-nonce-a" };
    const patch = role === "bot" ? { botUserId: "555", botLogin: "fixturebot", twitchBotDisplayName: "FixtureBot", botTokenEnc: token("fixture-bot"), twitchEnabled: false }
      : { broadcasterUserId: "999", broadcasterLogin: "fixturecreator", broadcasterTokenEnc: token("fixture-creator"), channelName: "fixturecreator", twitchEnabled: false };
    await beginOwnerTwitchConnection(attempt, app.twitchClientId!, app.twitchClientSecretEnc!);
    await ownerCaller.settings.disconnectTwitch({ role });
    check((await getSettings()).permissionSyncTwitch === (role === "bot"), "Only disconnecting the broadcaster resets Twitch role checks");
    check(!await verifyOwnerTwitchConnection(attempt, app.twitchClientId!, app.twitchClientSecretEnc!), "Owner disconnect invalidates pending " + role + " exchange");
    check(!await saveTwitchConnection(app.twitchClientId!, app.twitchClientSecretEnc!, patch, attempt), "Delayed owner " + role + " callback cannot restore credentials");
    const current = { ...attempt, state: role + ":owner-nonce-b" };
    await beginOwnerTwitchConnection(current, app.twitchClientId!, app.twitchClientSecretEnc!);
    check(!await saveTwitchConnection("stale-client", app.twitchClientSecretEnc!, patch, current), "Owner OAuth callback rejects a different application ID");
    check(!await saveTwitchConnection(app.twitchClientId!, app.twitchClientSecretEnc!, patch, { ...current, sessionId: "another-session" }), "Owner OAuth state is session-bound");
    check(await saveTwitchConnection(app.twitchClientId!, app.twitchClientSecretEnc!, patch, current), "Current owner " + role + " nonce saves once");
    check((await ownerCaller.settings.get()).botName === (role === "bot" ? "FixtureBot" : "ServerHelper"), "Only the Twitch bot takes priority over Discord");
    check(!await saveTwitchConnection(app.twitchClientId!, app.twitchClientSecretEnc!, patch, current), "Owner " + role + " callback cannot replay");
    const old = { ...attempt, state: role + ":owner-nonce-c" };
    const next = { ...attempt, state: role + ":owner-nonce-d" };
    await beginOwnerTwitchConnection(old, app.twitchClientId!, app.twitchClientSecretEnc!);
    await beginOwnerTwitchConnection(next, app.twitchClientId!, app.twitchClientSecretEnc!);
    check(!await saveTwitchConnection(app.twitchClientId!, app.twitchClientSecretEnc!, patch, old), "New owner OAuth attempt supersedes old callback");
    const rotated = encrypt("rotated-fixture-secret");
    await updateSettings({ twitchClientSecretEnc: rotated });
    check(!await verifyOwnerTwitchConnection(next, app.twitchClientId!, rotated), "Owner OAuth nonce binds the app secret at connection start");
    check(!await saveTwitchConnection(app.twitchClientId!, rotated, patch, next), "Same-client secret rotation rejects a pending owner callback");
    await ownerCaller.settings.disconnectTwitch({ role });
    await updateSettings({ twitchClientSecretEnc: app.twitchClientSecretEnc });
    const racing = { ...attempt, state: role + ":owner-race" };
    await beginOwnerTwitchConnection(racing, app.twitchClientId!, app.twitchClientSecretEnc!);
    await Promise.all([saveTwitchConnection(app.twitchClientId!, app.twitchClientSecretEnc!, patch, racing), ownerCaller.settings.disconnectTwitch({ role })]);
    const disconnected = await getSettings();
    check(disconnected.twitchBotDisplayName === null && (await ownerCaller.settings.get()).botName === "ServerHelper", "Disconnect restores the Discord name");
    check(role === "bot" ? disconnected.botTokenEnc === null : disconnected.broadcasterTokenEnc === null,
      "Concurrent owner callback and disconnect finish disconnected");
  }
  const replaced = await ownerCaller.settings.configureDiscord({
    applicationId: app.discordApplicationId!, guildId: app.discordGuildId!, token: "new-disposable-discord-token-never-used",
  });
  check(replaced.botName === "Community Bot" && replaced.botNames?.custom === "Private draft", "Replacing a token drops the old Discord name and preserves the private custom name");
  await assert.rejects(() => ownerCaller.settings.configureDiscord({ applicationId: "567890123456789012", guildId: app.discordGuildId! }), { code: "BAD_REQUEST" }); checks++;
  const newDiscord = await ownerCaller.settings.configureDiscord({ applicationId: "567890123456789012", guildId: app.discordGuildId!, token: "replacement-application-discord-token" });
  check(!newDiscord.discordEnabled && !newDiscord.discordOAuthConfigured, "Replacing the Discord application pauses the connection and clears the old OAuth secret");
  await updateSettings({ permissionSyncTwitch: true });
  await ownerCaller.settings.configureTwitch({ clientId: "replacementfixtureapp", clientSecret: "replacement-app-secret" });
  check(!(await getSettings()).permissionSyncTwitch, "Replacing the Twitch application clears prior role checks");
  await assert.rejects(() => beginOwnerTwitchConnection({ userId: ownerSession.userId, sessionId: ownerSession.id, role: "bot", state: "" }, app.twitchClientId!, app.twitchClientSecretEnc!)); checks++;
} finally {
  globalThis.fetch = realFetch; Date.now = realNow;
  try {
    await db.$client.query("DELETE FROM twitch_chat WHERE id = ANY($1::text[])", [chatIds]);
    for (const id of [first.id, second.id]) for (const provider of ["twitch", "discord"] as const) await deletePlatformIdentity(id, provider);
    await db.$client.query("DELETE FROM verification WHERE identifier = ANY($1::text[])", [ownerFixtureIds.flatMap((id) => [`owner-twitch:${id}:bot`, `owner-twitch:${id}:broadcaster`])]);
    await db.$client.query('DELETE FROM "user" WHERE id IN ($1, $2) OR email = ANY($3::text[])', [first.id, second.id, oauthEmails]);
    await db.delete(permissionMapping);
    for (const mapping of originalMappings) await upsertPermissionMapping(mapping);
    await db.delete(runtime);
    if (originalRuntimes.length) await db.insert(runtime).values(originalRuntimes);
    const { id: _id, createdAt: _created, updatedAt: _updated, ...restore } = original;
    await updateSettings(restore);
  } finally { await db.$client.end(); }
}
console.log(`Access integration checks passed: ${checks}. Provider calls were mocked; original settings and mappings restored.`);
