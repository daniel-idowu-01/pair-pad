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

const LOGIN_RATE_LIMIT = { limit: 5, windowMs: 15 * 60_000 };

async function clientKey(): Promise<string> {
  const h = await headers();
  const forwardedFor = h.get("x-forwarded-for");
  return forwardedFor ? forwardedFor.split(",")[0].trim() : "unknown";
}

export async function adminLogin(formData: FormData) {
  const ip = await clientKey();

  if (!checkRateLimit(`admin-login:${ip}`, LOGIN_RATE_LIMIT).allowed) {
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
  try {
    await revokeAdminSessionToken(store.get(ADMIN_SESSION_COOKIE)?.value);
  } catch (err) {
    console.error("Failed to revoke admin session on logout:", err);
  }
  // maxAge 0 rather than .delete(), which can silently no-op when attributes don't match.
  store.set(ADMIN_SESSION_COOKIE, "", { ...ADMIN_SESSION_COOKIE_OPTIONS, maxAge: 0 });
  redirect("/admin/login");
}
