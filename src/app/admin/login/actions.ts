"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_COOKIE_OPTIONS,
  ADMIN_SESSION_MAX_AGE_SECONDS,
  createAdminSessionToken,
  revokeAdminSessionToken,
  verifyAdminSecret,
} from "@/lib/admin";
import { logEvent } from "@/lib/analytics";
import { checkRateLimit } from "@/lib/rateLimit";

// Tight on purpose: this gate has no username, no lockout-by-account, just
// one shared secret - rate limiting by IP is the only thing standing
// between a wrong guess and an online brute-force loop.
const LOGIN_RATE_LIMIT = { limit: 5, windowMs: 15 * 60_000 };

async function clientKey(): Promise<string> {
  const h = await headers();
  const forwardedFor = h.get("x-forwarded-for");
  return forwardedFor ? forwardedFor.split(",")[0].trim() : "unknown";
}

export async function adminLogin(formData: FormData) {
  const ip = await clientKey();

  if (!checkRateLimit(`admin-login:${ip}`, LOGIN_RATE_LIMIT).allowed) {
    // IP, not the usual metadata-only policy (see analytics.ts) - a failed
    // admin login is a security signal, not user content, and knowing where
    // brute-force attempts come from is the whole point of logging it.
    await logEvent("admin_login_failed", { metadata: { ip, reason: "rate_limited" } });
    redirect("/admin/login?error=1");
  }

  const key = formData.get("key");
  if (typeof key !== "string" || key.length === 0 || !verifyAdminSecret(key)) {
    await logEvent("admin_login_failed", { metadata: { ip, reason: "invalid_key" } });
    redirect("/admin/login?error=1");
  }

  const store = await cookies();
  store.set(ADMIN_SESSION_COOKIE, createAdminSessionToken(), {
    ...ADMIN_SESSION_COOKIE_OPTIONS,
    maxAge: ADMIN_SESSION_MAX_AGE_SECONDS,
  });
  await logEvent("admin_login_succeeded", { metadata: { ip } });
  redirect("/admin");
}

export async function adminLogout() {
  const store = await cookies();
  // Revoked server-side first, so the token stops working everywhere - not
  // just in this browser. A failure here still clears the cookie below.
  try {
    await revokeAdminSessionToken(store.get(ADMIN_SESSION_COOKIE)?.value);
  } catch (err) {
    console.error("Failed to revoke admin session on logout:", err);
  }
  // Same options as the set above, maxAge 0 instead of `.delete()`'s
  // shorthand - verified `.delete()` can silently no-op if its attributes
  // don't exactly match the cookie it's meant to clear.
  store.set(ADMIN_SESSION_COOKIE, "", { ...ADMIN_SESSION_COOKIE_OPTIONS, maxAge: 0 });
  redirect("/admin/login");
}
