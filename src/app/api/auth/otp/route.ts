import { NextRequest, NextResponse } from "next/server";
import { createEmailOtp, isEmailOtpLocked, normalizeEmail, sendEmailOtp } from "@/lib/emailOtp";
import { checkRateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";

function clientIp(request: NextRequest): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

export async function POST(request: NextRequest) {
  let body: { email?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  }

  const email = typeof body.email === "string" ? normalizeEmail(body.email) : null;
  if (!email) return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });

  const ip = clientIp(request);
  if (!checkRateLimit(`email-otp:ip:${ip}`, { limit: 5, windowMs: 15 * 60_000 }).allowed) {
    return NextResponse.json({ error: "Too many codes requested. Try again in 15 minutes." }, { status: 429 });
  }
  if (!checkRateLimit(`email-otp:email:${email}`, { limit: 3, windowMs: 15 * 60_000 }).allowed) {
    return NextResponse.json({ error: "Too many codes requested. Try again in 15 minutes." }, { status: 429 });
  }

  try {
    // A new code couldn't be used anyway until the lockout ends - say so
    // instead of sending one that will be rejected.
    if (await isEmailOtpLocked(email)) {
      return NextResponse.json(
        { error: "Too many incorrect codes for this email. Try again in an hour." },
        { status: 429 }
      );
    }
    const code = await createEmailOtp(email);
    await sendEmailOtp(email, code);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Failed to send email OTP:", error);
    return NextResponse.json({ error: "We could not send a sign-in code. Try again shortly." }, { status: 503 });
  }
}
