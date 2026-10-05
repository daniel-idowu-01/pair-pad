import crypto from "node:crypto";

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

export function isValidAdminSessionToken(token: string | undefined | null): boolean {
  if (!token) return false;
  const [issuedAt, signature] = token.split(".");
  if (!issuedAt || !signature) return false;

  const expected = sign(issuedAt);
  const sigBuf = Buffer.from(signature, "hex");
  const expectedBuf = Buffer.from(expected, "hex");
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) return false;

  const age = Date.now() - Number(issuedAt);
  return Number.isFinite(age) && age >= 0 && age < SESSION_MAX_AGE_MS;
}
