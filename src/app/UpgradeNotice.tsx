"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import styles from "./UpgradeNotice.module.css";

/**
 * Shows the outcome of a Paystack checkout. /api/paystack/callback
 * redirects to `/rooms?upgraded=true` on success and `/?upgrade_failed=1`
 * on failure - previously nothing read either flag, so the user never
 * learned whether the upgrade worked.
 *
 * The flag is read once, then stripped from the URL, so a refresh or a
 * shared link doesn't show it again.
 *
 * Uses useSearchParams, so render it inside <Suspense> - otherwise a
 * prerendered page fails the production build.
 */

const FLAGS = ["upgraded", "upgrade_failed"] as const;

type Notice = { tone: "success" | "failure"; title: string; body: string };

const NOTICES: Record<(typeof FLAGS)[number], Notice> = {
  upgraded: {
    tone: "success",
    title: "You're on Pro.",
    body: "Every language runs, your rooms have no collaborator cap, and you can share view-only links.",
  },
  // The webhook activates Pro independently of this redirect, so a failed
  // redirect check doesn't mean the payment failed - say so rather than
  // telling someone who was charged that nothing happened.
  upgrade_failed: {
    tone: "failure",
    title: "We couldn't confirm your upgrade.",
    body: "If your payment went through, Pro will switch on automatically within a few minutes. Otherwise, you can try upgrading again.",
  },
};

export default function UpgradeNotice() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const [notice, setNotice] = useState<Notice | null>(() => {
    const flag = FLAGS.find((f) => searchParams.has(f));
    return flag ? NOTICES[flag] : null;
  });

  useEffect(() => {
    if (!FLAGS.some((f) => searchParams.has(f))) return;
    const rest = new URLSearchParams(searchParams);
    FLAGS.forEach((f) => rest.delete(f));
    const query = rest.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [searchParams, pathname, router]);

  if (!notice) return null;

  return (
    <div
      className={`${styles.notice} ${notice.tone === "success" ? styles.success : styles.failure}`}
      role={notice.tone === "success" ? "status" : "alert"}
    >
      <p className={styles.text}>
        <span className={styles.title}>{notice.title}</span> {notice.body}
      </p>
      <button type="button" className={styles.dismiss} onClick={() => setNotice(null)} aria-label="Dismiss">
        ×
      </button>
    </div>
  );
}
