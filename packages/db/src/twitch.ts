import { and, eq } from "drizzle-orm";
import { decrypt, encrypt } from "./crypto";
import { db } from "./index";
import { settings } from "./schema/settings";

// Twitch OAuth token bundle, stored AES-GCM-encrypted in settings.*TokenEnc.
// Shape matches @twurple/auth's AccessToken so the worker can hand it straight
// to RefreshingAuthProvider (db package stays twurple-free).
export interface StoredTwitchToken {
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number | null;
  obtainmentTimestamp: number;
  scope: string[];
}

export function encodeToken(t: StoredTwitchToken): string {
  return encrypt(JSON.stringify(t));
}

export function decodeToken(blob: string): StoredTwitchToken {
  return JSON.parse(decrypt(blob)) as StoredTwitchToken;
}

export function refreshCreatorToken(
  attempt: { clientId: string; secretEnc: string; broadcasterId: string; expectedToken: string },
  refresh: (previous: StoredTwitchToken) => Promise<StoredTwitchToken>,
) {
  return db.transaction(async (tx) => {
    // Both workers and the web app serialize refresh-token rotation on this row.
    const [current] = await tx.select({ token: settings.broadcasterTokenEnc }).from(settings).where(and(
      eq(settings.id, "singleton"),
      eq(settings.twitchClientId, attempt.clientId),
      eq(settings.twitchClientSecretEnc, attempt.secretEnc),
      eq(settings.broadcasterUserId, attempt.broadcasterId),
    )).for("update");
    if (!current?.token) throw new Error("Creator connection changed. Reconnect the Twitch account.");
    if (current.token !== attempt.expectedToken) return current.token;
    const updated = encodeToken(await refresh(decodeToken(current.token)));
    await tx.update(settings).set({ broadcasterTokenEnc: updated }).where(eq(settings.id, "singleton"));
    return updated;
  });
}
