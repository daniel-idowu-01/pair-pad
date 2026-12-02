import crypto from "node:crypto";
import { getRevokedAdminSessionsCollection } from "@/lib/mongo";

/**
 * Admin access: one shared secret (ADMIN_SECRET), not a GitHub account - see
 * src/app/admin/login/actions.ts for where this gets used. No role system,
 * no per-admin accounts; whoever has the secret has access, same trust model
 * as AUTH_SECRET already has for session signing.
 *
 * The secret itself never sits in the browser, though - logging in issues a
 * signed, time-limited session token instead (an HMAC over an issued-at
 * timestamp, keyed by ADMIN_SECRET), stored in an httpOnly cookie. If that
 * cookie ever leaked, it's good for session-length, not the secret itself,
 * and it can't be forged without knowing ADMIN_SECRET.
 */

export const ADMIN_SESSION_COOKIE = "pairpad_admin_session";
const SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24h - short enough that a leaked cookie doesn't grant indefinite access.
export const ADMIN_SESSION_MAX_AGE_SECONDS = SESSION_MAX_AGE_MS / 1000;

// Shared by the set (login) and clear (logout) calls - a clearing cookie
// only actually clears if its attributes match the one being cleared
// (confirmed: clearing without an explicit matching `secure`/`sameSite`
// silently no-ops in some browsers instead of erroring, which is exactly
// the kind of bug that's invisible until someone actually tries to log out).
export const ADMIN_SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/admin",
};

function getSecret(): string {
  const secret = process.env.ADMIN_SECRET;
  if (!secret) throw new Error("ADMIN_SECRET is not set");
  return secret;
}

function sha256(input: string): Buffer {
  return crypto.createHash("sha256").update(input, "utf8").digest();
}

// Comparing fixed-length digests, not the raw strings: timingSafeEqual
// throws on a length mismatch, which a short guess would trigger constantly
// and which itself leaks something (the true length) if handled by falling
// back to a fast-path "false". Hashing first sidesteps that entirely - both
// sides are always 32 bytes, so the one real comparison is always
// constant-time, including for a totally wrong-length guess.
export function verifyAdminSecret(candidate: string): boolean {
  return crypto.timingSafeEqual(sha256(candidate), sha256(getSecret()));
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", getSecret()).update(payload).digest("hex");
}

export function createAdminSessionToken(): string {
  const issuedAt = Date.now().toString();
  return `${issuedAt}.${sign(issuedAt)}`;
}

// Signature and age only - see isAdminSessionActive for the full check.
// Returns when the token expires, or null if it isn't valid.
function verifyAdminSessionToken(token: string | undefined | null): Date | null {
  if (!token) return null;
  const [issuedAt, signature] = token.split(".");
  if (!issuedAt || !signature) return null;

  const expected = sign(issuedAt);
  const sigBuf = Buffer.from(signature, "hex");
  const expectedBuf = Buffer.from(expected, "hex");
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  const age = Date.now() - Number(issuedAt);
  if (!Number.isFinite(age) || age < 0 || age >= SESSION_MAX_AGE_MS) return null;
  return new Date(Number(issuedAt) + SESSION_MAX_AGE_MS);
}

function tokenId(token: string): string {
  return sha256(token).toString("hex");
}

// The token is genuine, unexpired, and hasn't been logged out. Logging out
// used to only clear the cookie, so a copy of the token (a leaked cookie, a
// second browser) stayed valid for its full 24h. Fails closed: if the
// revocation list can't be read, the session is treated as inactive.
export async function isAdminSessionActive(token: string | undefined | null): Promise<boolean> {
  if (!token || !verifyAdminSessionToken(token)) return false;
  try {
    const revoked = await getRevokedAdminSessionsCollection();
    return (await revoked.findOne({ _id: tokenId(token) })) === null;
  } catch (err) {
    console.error("Failed to check admin session revocation:", err);
    return false;
  }
}

// Revokes one session token until it would have expired anyway. A no-op for
// a token that's already invalid.
export async function revokeAdminSessionToken(token: string | undefined | null): Promise<void> {
  const expiresAt = verifyAdminSessionToken(token);
  if (!token || !expiresAt) return;
  const revoked = await getRevokedAdminSessionsCollection();
  await revoked.updateOne({ _id: tokenId(token) }, { $set: { expiresAt } }, { upsert: true });
}
