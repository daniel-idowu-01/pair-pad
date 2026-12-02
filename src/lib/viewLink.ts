import crypto from "node:crypto";

/**
 * View-only (spectator) link tokens. A spectator link is /view/<token>,
 * where the token is the room id *encrypted* (AES-256-GCM), not just signed:
 * the room id itself is the edit capability - anyone who knows it can open
 * /room/<id> and edit - so a view link must not reveal it.
 *
 * server/collab-server.mjs decrypts the same tokens (it can't import
 * TypeScript, so it keeps its own copy of decryptViewToken) and serves
 * those connections read-only. Change both together.
 *
 * Keys are derived from AUTH_SECRET, which both processes already share
 * (see deploy/setup-server.sh), with a purpose label per key so these never
 * collide with any other use of that secret. Rotating AUTH_SECRET
 * invalidates every view link (and every session).
 *
 * The IV is derived from the room id rather than random, so the same room
 * always gets the same link - copying it twice doesn't produce two
 * different URLs. Equal room ids giving equal tokens is the only thing that
 * reveals, and the token is per-room by design anyway.
 */

const VERSION = "v1";

function deriveKey(purpose: string): Buffer {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  return crypto.createHmac("sha256", secret).update(`pair-pad:view-link:${purpose}:${VERSION}`).digest();
}

// The room name exactly as the collab server will key it: the editor's
// WebSocket path is `/${roomId}` and the server decodeURIComponent()s it.
export function collabRoomName(roomId: string): string {
  try {
    return decodeURIComponent(roomId) || "default";
  } catch {
    return roomId || "default";
  }
}

export function createViewToken(roomId: string): string {
  const roomName = collabRoomName(roomId);
  const iv = crypto.createHmac("sha256", deriveKey("iv")).update(roomName).digest().subarray(0, 12);
  const cipher = crypto.createCipheriv("aes-256-gcm", deriveKey("enc"), iv);
  const ciphertext = Buffer.concat([cipher.update(roomName, "utf8"), cipher.final()]);
  return Buffer.concat([iv, ciphertext, cipher.getAuthTag()]).toString("base64url");
}

// Returns the room name, or null for anything that isn't a token this
// server issued (tampered, truncated, or made with a different secret).
export function decryptViewToken(token: string): string | null {
  try {
    const raw = Buffer.from(token, "base64url");
    if (raw.length < 12 + 1 + 16) return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", deriveKey("enc"), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    return Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
