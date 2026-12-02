import crypto from "node:crypto";

// Encrypted, not just signed: the room id is the edit capability, so a view link must not reveal it. Mirrored in server/collab-server.mjs.

const VERSION = "v1";

function deriveKey(purpose: string): Buffer {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  return crypto.createHmac("sha256", secret).update(`pair-pad:view-link:${purpose}:${VERSION}`).digest();
}

// Matches the collab server, which decodeURIComponent()s the WebSocket path.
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
