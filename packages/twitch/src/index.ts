import { ApiClient } from "@twurple/api";
import { getTokenInfo, InvalidTokenError, StaticAuthProvider } from "@twurple/auth";
import { decrypt } from "@community-bot/db/crypto";
import type { Settings } from "@community-bot/db/schema/settings";
import { decodeToken, refreshCreatorToken, type StoredTwitchToken } from "@community-bot/db/twitch";

async function rotate(clientId: string, secretEnc: string, previous: StoredTwitchToken): Promise<StoredTwitchToken> {
  if (!previous.refreshToken) throw new Error("Reconnect the creator's Twitch account.");
  const response = await fetch("https://id.twitch.tv/oauth2/token", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(5_000),
    body: new URLSearchParams({
      client_id: clientId, client_secret: decrypt(secretEnc),
      grant_type: "refresh_token", refresh_token: previous.refreshToken,
    }),
  });
  if (!response.ok) throw new Error("Could not refresh the creator's Twitch authorization.");
  const { access_token, refresh_token, expires_in, scope } = await response.json();
  if (typeof access_token !== "string" || !access_token || !Number.isFinite(expires_in) || expires_in <= 0
    || !Array.isArray(scope) || scope.some((value) => typeof value !== "string"))
    throw new Error("Twitch returned an invalid creator token.");
  return {
    accessToken: access_token, refreshToken: typeof refresh_token === "string" && refresh_token ? refresh_token : previous.refreshToken,
    expiresIn: expires_in, obtainmentTimestamp: Date.now(), scope,
  };
}

export async function getCreatorClient(settings: Settings, requiredScopes: readonly string[] = []) {
  const { twitchClientId, twitchClientSecretEnc, broadcasterUserId, broadcasterTokenEnc } = settings;
  if (!twitchClientId || !twitchClientSecretEnc || !broadcasterUserId || !broadcasterTokenEnc) {
    throw new Error("Connect the creator's Twitch account first.");
  }
  let encryptedToken = broadcasterTokenEnc;
  let token = decodeToken(encryptedToken);
  const expired = token.expiresIn !== null && token.obtainmentTimestamp + token.expiresIn * 1000 < Date.now() + 30_000;
  let identity = expired ? null : await getTokenInfo(token.accessToken, twitchClientId).catch((error) => {
    if (error instanceof InvalidTokenError) return null;
    throw error;
  });
  if (!identity) {
    encryptedToken = await refreshCreatorToken({
      clientId: twitchClientId, secretEnc: twitchClientSecretEnc,
      broadcasterId: broadcasterUserId, expectedToken: encryptedToken,
    }, (previous) => rotate(twitchClientId, twitchClientSecretEnc, previous));
    token = decodeToken(encryptedToken);
    identity = await getTokenInfo(token.accessToken, twitchClientId);
  }
  if (identity.userId !== broadcasterUserId || identity.clientId !== twitchClientId) throw new Error("Creator Twitch identity does not match this application.");
  if (!requiredScopes.every((scope) => identity.scopes.includes(scope))) throw new Error("Reconnect the creator and approve the required Twitch permissions.");
  const auth = new StaticAuthProvider(twitchClientId, token, identity.scopes);
  const api = new ApiClient({ authProvider: auth });
  return { auth, api, userId: broadcasterUserId };
}
