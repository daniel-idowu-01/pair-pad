// Admin access is an env-var email allowlist, not a Mongo-stored role - this
// app has no role system otherwise (billing.ts only distinguishes
// free/pro), and an allowlist means granting/revoking admin access is a
// server-config change + restart, never a webhook or client request away.
function adminEmails(): Set<string> {
  const raw = process.env.ADMIN_EMAILS ?? "";
  return new Set(
    raw
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function isAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return adminEmails().has(email.toLowerCase());
}
