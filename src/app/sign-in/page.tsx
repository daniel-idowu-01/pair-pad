"use client";

import { FormEvent, useMemo, useState } from "react";
import { signIn } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import styles from "./sign-in.module.css";

export default function SignInPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackUrl = useMemo(() => {
    const candidate = searchParams.get("callbackUrl");
    return candidate?.startsWith("/") ? candidate : "/";
  }, [searchParams]);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function requestCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");

    try {
      const response = await fetch("/api/auth/otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        setMessage(data.error ?? "We could not send a code. Try again shortly.");
        return;
      }
      setStep("code");
      setMessage(`We sent a six-digit code to ${email.trim().toLowerCase()}.`);
    } catch {
      setMessage("We could not send a code. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");

    try {
      const result = await signIn("email-otp", {
        email,
        code,
        redirect: false,
      });
      if (result?.error) {
        setMessage("That code is invalid or has expired. Request a new one and try again.");
        return;
      }
      router.replace(callbackUrl);
      router.refresh();
    } catch {
      setMessage("We could not sign you in. Try again shortly.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={styles.page}>
      <section className={styles.card} aria-labelledby="sign-in-title">
        <a className={styles.brand} href="/">pair pad</a>
        <h1 id="sign-in-title">Sign in with email</h1>
        <p className={styles.subtitle}>No password. We&apos;ll send a one-time code to your inbox.</p>

        {step === "email" ? (
          <form onSubmit={requestCode} className={styles.form}>
            <label htmlFor="email">Email address</label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              required
              autoFocus
            />
            <button type="submit" disabled={busy}>{busy ? "Sending code..." : "Email me a code"}</button>
          </form>
        ) : (
          <form onSubmit={verifyCode} className={styles.form}>
            <label htmlFor="code">Six-digit code</label>
            <input
              id="code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="123456"
              required
              autoFocus
            />
            <button type="submit" disabled={busy || code.length !== 6}>{busy ? "Signing in..." : "Sign in"}</button>
            <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => {
              setStep("email");
              setCode("");
              setMessage("");
            }}>
              Use a different email
            </button>
          </form>
        )}

        {message && <p className={styles.message} role="status">{message}</p>}
      </section>
    </main>
  );
}
