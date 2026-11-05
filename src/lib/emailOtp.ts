import crypto from "node:crypto";
import { getEmailOtpsCollection } from "@/lib/mongo";

const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;

export function normalizeEmail(value: string): string | null {
  const email = value.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254 ? email : null;
}

function hashCode(email: string, code: string): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  return crypto.createHash("sha256").update(`${email}:${code}:${secret}`).digest("hex");
}

export async function createEmailOtp(email: string): Promise<string> {
  const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
  const now = new Date();
  const otps = await getEmailOtpsCollection();

  await otps.updateOne(
    { _id: email },
    {
      $set: {
        codeHash: hashCode(email, code),
        attempts: 0,
        expiresAt: new Date(now.getTime() + OTP_TTL_MS),
        createdAt: now,
      },
    },
    { upsert: true }
  );

  return code;
}

export async function verifyEmailOtp(email: string, code: string): Promise<boolean> {
  if (!/^\d{6}$/.test(code)) return false;

  const otps = await getEmailOtpsCollection();
  const match = await otps.findOneAndDelete({
    _id: email,
    codeHash: hashCode(email, code),
    expiresAt: { $gt: new Date() },
    attempts: { $lt: MAX_ATTEMPTS },
  });

  if (match) return true;

  await otps.updateOne(
    { _id: email, expiresAt: { $gt: new Date() } },
    { $inc: { attempts: 1 } }
  );
  return false;
}

export async function sendEmailOtp(email: string, code: string): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from) throw new Error("Email delivery is not configured");

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [email],
      subject: "Your Pair Pad sign-in code",
      text: `Your Pair Pad sign-in code is ${code}. It expires in 10 minutes. If you did not request it, you can ignore this email.`,
    }),
  });

  if (!response.ok) throw new Error(`Email provider rejected OTP request (${response.status})`);
}

export function emailUserName(email: string): string {
  return email.split("@")[0] || "Pair Pad user";
}
