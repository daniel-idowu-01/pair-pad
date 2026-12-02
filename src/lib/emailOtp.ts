import crypto from "node:crypto";
import { getEmailOtpFailuresCollection, getEmailOtpsCollection } from "@/lib/mongo";

const OTP_TTL_MS = 10 * 60 * 1000;
// Per code. Requesting a new code starts a fresh code with fresh attempts,
// so this alone doesn't bound guessing - the per-email lockout below does.
const MAX_ATTEMPTS = 5;
// Per email, across every code issued to it in the window. Stored in Mongo
// (not the in-memory rate limiter) so a restart doesn't reset it. 10 wrong
// guesses an hour against a 1-in-a-million code.
const MAX_FAILURES_PER_WINDOW = 10;
const FAILURE_WINDOW_MS = 60 * 60 * 1000;

function otpEmailHtml(code: string): string {
  const year = new Date().getFullYear();

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="x-apple-disable-message-reformatting" />
    <title>Your Pair Pad sign-in code</title>
  </head>
  <body style="margin:0; padding:0; background-color:#f4f7f6; color:#16211e; font-family:Arial, Helvetica, sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f4f7f6;">
      <tr>
        <td align="center" style="padding:48px 20px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;">
            <tr>
              <td align="center" style="padding:0 0 28px;">
                <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                  <tr>
                    <td style="background-color:#34d399; border-radius:8px; color:#082f25; font-family:Arial, Helvetica, sans-serif; font-size:20px; font-weight:700; line-height:36px; text-align:center; width:36px;">&lt;/&gt;</td>
                    <td style="color:#16211e; font-family:Arial, Helvetica, sans-serif; font-size:28px; font-weight:700; letter-spacing:-0.5px; padding-left:10px;">pair pad</td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="background-color:#ffffff; border:1px solid #d6dfdb; border-radius:12px; padding:40px;">
                <p style="color:#34d399; font-family:Arial, Helvetica, sans-serif; font-size:12px; font-weight:700; letter-spacing:1.2px; margin:0 0 14px; text-transform:uppercase;">Secure sign in</p>
                <h1 style="color:#16211e; font-family:Arial, Helvetica, sans-serif; font-size:26px; font-weight:700; line-height:1.25; margin:0 0 12px;">Your one-time code</h1>
                <p style="color:#52615b; font-family:Arial, Helvetica, sans-serif; font-size:16px; line-height:1.55; margin:0 0 28px;">Use this code to sign in to Pair Pad. It expires in 10 minutes.</p>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 28px;">
                  <tr>
                    <td align="center" style="background-color:#ecfdf5; border:1px solid #a7f3d0; border-radius:10px; color:#064e3b; font-family:'Courier New', Courier, monospace; font-size:32px; font-weight:700; letter-spacing:10px; padding:20px 14px 20px 24px;">${code}</td>
                  </tr>
                </table>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-top:1px solid #e1e8e4;">
                  <tr>
                    <td style="padding-top:24px;">
                      <p style="color:#52615b; font-family:Arial, Helvetica, sans-serif; font-size:14px; line-height:1.6; margin:0;">If you did not request this code, you can safely ignore this email. Never share this code with anyone.</p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td align="center" style="color:#718079; font-family:Arial, Helvetica, sans-serif; font-size:12px; line-height:1.5; padding:24px 16px 0;">&copy; ${year} Pair Pad<br />Code together, live.</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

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

// True while this email has used up its failed attempts for the window -
// no code is accepted, even a correct one, and none should be sent.
export async function isEmailOtpLocked(email: string): Promise<boolean> {
  const failures = await getEmailOtpFailuresCollection();
  const row = await failures.findOne({ _id: email, expiresAt: { $gt: new Date() } });
  return (row?.failures ?? 0) >= MAX_FAILURES_PER_WINDOW;
}

async function recordFailure(email: string) {
  const failures = await getEmailOtpFailuresCollection();
  const now = new Date();
  // A window that has ended but not yet been swept by the TTL monitor
  // (it runs about once a minute) is replaced rather than added to.
  await failures.deleteOne({ _id: email, expiresAt: { $lte: now } });
  await failures.updateOne(
    { _id: email },
    { $inc: { failures: 1 }, $setOnInsert: { expiresAt: new Date(now.getTime() + FAILURE_WINDOW_MS) } },
    { upsert: true }
  );
}

export async function verifyEmailOtp(email: string, code: string): Promise<boolean> {
  // Checked before the code itself: a lockout that still accepted a correct
  // guess wouldn't stop guessing at all.
  if (await isEmailOtpLocked(email)) return false;

  if (!/^\d{6}$/.test(code)) {
    await recordFailure(email);
    return false;
  }

  const otps = await getEmailOtpsCollection();
  const match = await otps.findOneAndDelete({
    _id: email,
    codeHash: hashCode(email, code),
    expiresAt: { $gt: new Date() },
    attempts: { $lt: MAX_ATTEMPTS },
  });

  if (match) {
    // A successful sign-in clears past mistakes.
    const failures = await getEmailOtpFailuresCollection();
    await failures.deleteOne({ _id: email });
    return true;
  }

  await otps.updateOne(
    { _id: email, expiresAt: { $gt: new Date() } },
    { $inc: { attempts: 1 } }
  );
  await recordFailure(email);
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
      html: otpEmailHtml(code),
    }),
  });

  if (!response.ok) throw new Error(`Email provider rejected OTP request (${response.status})`);
}

export function emailUserName(email: string): string {
  return email.split("@")[0] || "Pair Pad user";
}
