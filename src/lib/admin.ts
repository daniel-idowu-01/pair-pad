import crypto from "node:crypto";
import { getRevokedAdminSessionsCollection } from "@/lib/mongo";

export const ADMIN_SESSION_COOKIE = "pairpad_admin_session";
const SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24h - short enough that a leaked cookie doesn't grant indefinite access.
export const ADMIN_SESSION_MAX_AGE_SECONDS = SESSION_MAX_AGE_MS / 1000;

// Clearing a cookie only works if these attributes match the original.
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

// Hashed first so timingSafeEqual always compares equal lengths and can't leak the secret's length.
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

export async function revokeAdminSessionToken(token: string | undefined | null): Promise<void> {
  const expiresAt = verifyAdminSessionToken(token);
  if (!token || !expiresAt) return;
  const revoked = await getRevokedAdminSessionsCollection();
  await revoked.updateOne({ _id: tokenId(token) }, { $set: { expiresAt } }, { upsert: true });
}
