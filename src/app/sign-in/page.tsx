"use client";

import { useMemo, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from "react";
import Link from "next/link";
import { signIn } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import styles from "./sign-in.module.css";

const CODE_LENGTH = 6;
const emptyCode = () => Array<string>(CODE_LENGTH).fill("");

/**
 * The sign-in flow as one state:
 *
 *   enter-email -> sending -> enter-code -> verifying -> redirecting
 *        ^            |            ^            |
 *        +-- error ---+            +-- error ---+
 *
 * A failure returns to the step the user retries from, carrying the error
 * there - so an error and the "we sent a code" confirmation can never be
 * mixed up, and the inputs are disabled exactly while a request is out.
 * "redirecting" keeps everything disabled while navigating away, so a
 * second submit can't race the redirect with an already-used code.
 */
type Phase =
  | { kind: "enter-email"; error: string | null }
  | { kind: "sending" }
  | { kind: "enter-code"; sentTo: string; error: string | null }
  | { kind: "verifying"; sentTo: string }
  | { kind: "redirecting" };

export default function SignInPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackUrl = useMemo(() => {
    const candidate = searchParams.get("callbackUrl");
    return candidate?.startsWith("/") ? candidate : "/";
  }, [searchParams]);
  const [email, setEmail] = useState("");
  const [codeDigits, setCodeDigits] = useState<string[]>(emptyCode);
  const [phase, setPhase] = useState<Phase>({ kind: "enter-email", error: null });
  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const code = codeDigits.join("");

  const onCodeStep = phase.kind === "enter-code" || phase.kind === "verifying" || phase.kind === "redirecting";
  const busy = phase.kind === "sending" || phase.kind === "verifying" || phase.kind === "redirecting";

  function focusOtpInput(index: number) {
    requestAnimationFrame(() => otpInputRefs.current[index]?.focus());
  }

  // Applies new digits and auto-submits once all six are in.
  function updateCode(next: string[]) {
    setCodeDigits(next);
    if (next.every(Boolean)) void submitCode(next.join(""));
  }

  function fillCode(startIndex: number, value: string) {
    const digits = value.replace(/\D/g, "").slice(0, CODE_LENGTH - startIndex).split("");
    if (digits.length === 0) return;

    const next = [...codeDigits];
    digits.forEach((digit, offset) => {
      next[startIndex + offset] = digit;
    });
    focusOtpInput(Math.min(startIndex + digits.length, CODE_LENGTH - 1));
    updateCode(next);
  }

  function handleDigitChange(index: number, value: string) {
    const digits = value.replace(/\D/g, "");
    if (digits.length > 1) {
      fillCode(index, digits);
      return;
    }

    const next = [...codeDigits];
    next[index] = digits;
    if (digits && index < CODE_LENGTH - 1) focusOtpInput(index + 1);
    updateCode(next);
  }

  function handleDigitKeyDown(index: number, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Backspace" && !codeDigits[index] && index > 0) {
      focusOtpInput(index - 1);
    }
    if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      focusOtpInput(index - 1);
    }
    if (event.key === "ArrowRight" && index < CODE_LENGTH - 1) {
      event.preventDefault();
      focusOtpInput(index + 1);
    }
  }

  function handleDigitPaste(index: number, event: ClipboardEvent<HTMLInputElement>) {
    event.preventDefault();
    fillCode(index, event.clipboardData.getData("text"));
  }

  async function requestCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (phase.kind !== "enter-email") return;
    setPhase({ kind: "sending" });

    try {
      const response = await fetch("/api/auth/otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        setPhase({ kind: "enter-email", error: data.error ?? "We could not send a code. Try again shortly." });
        return;
      }
      setCodeDigits(emptyCode());
      setPhase({ kind: "enter-code", sentTo: email.trim().toLowerCase(), error: null });
    } catch {
      setPhase({ kind: "enter-email", error: "We could not send a code. Check your connection and try again." });
    }
  }

  // Guarded on the phase, not a separate ref: React flushes each input
  // event's state update before the next event runs, so by the time a
  // second submit could fire (Enter after the sixth digit auto-submitted)
  // the phase is already "verifying".
  async function submitCode(submittedCode: string) {
    if (phase.kind !== "enter-code" || submittedCode.length !== CODE_LENGTH) return;
    const { sentTo } = phase;
    setPhase({ kind: "verifying", sentTo });

    const failWith = (error: string) => {
      // The code just tried is spent or wrong either way - clear it so the
      // next attempt starts clean instead of editing one digit and
      // auto-resubmitting the rest.
      setCodeDigits(emptyCode());
      setPhase({ kind: "enter-code", sentTo, error });
      focusOtpInput(0);
    };

    try {
      const result = await signIn("email-otp", {
        email,
        code: submittedCode,
        redirect: false,
      });
      if (result?.error) {
        failWith("That code is invalid or has expired. Check it, or use a different email to get a new one.");
        return;
      }
      setPhase({ kind: "redirecting" });
      router.replace(callbackUrl);
      router.refresh();
    } catch {
      failWith("We could not sign you in. Try again shortly.");
    }
  }

  async function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submitCode(code);
  }

  function useDifferentEmail() {
    setCodeDigits(emptyCode());
    setPhase({ kind: "enter-email", error: null });
  }

  const error = phase.kind === "enter-email" || phase.kind === "enter-code" ? phase.error : null;
  const info =
    phase.kind === "enter-code" || phase.kind === "verifying"
      ? `We sent a six-digit code to ${phase.sentTo}.`
      : phase.kind === "redirecting"
        ? "Signed in. Redirecting…"
        : null;

  return (
    <main className={styles.page}>
      <section className={styles.card} aria-labelledby="sign-in-title">
        <Link className={styles.brand} href="/">pair pad</Link>
        <h1 id="sign-in-title">Sign in with email</h1>
        <p className={styles.subtitle}>No password. We&apos;ll send a one-time code to your inbox.</p>

        {!onCodeStep ? (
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
              disabled={busy}
            />
            <button type="submit" disabled={busy}>
              {phase.kind === "sending" ? "Sending code..." : "Email me a code"}
            </button>
          </form>
        ) : (
          <form onSubmit={verifyCode} className={styles.form}>
            <span className={styles.codeLabel}>Six-digit code</span>
            <div className={styles.otpInputs} role="group" aria-label="Six-digit sign-in code">
              {codeDigits.map((digit, index) => (
                <input
                  key={index}
                  ref={(element) => {
                    otpInputRefs.current[index] = element;
                  }}
                  className={styles.otpInput}
                  aria-label={`Digit ${index + 1} of ${CODE_LENGTH}`}
                  inputMode="numeric"
                  autoComplete={index === 0 ? "one-time-code" : "off"}
                  maxLength={CODE_LENGTH}
                  value={digit}
                  onChange={(event) => handleDigitChange(index, event.target.value)}
                  onKeyDown={(event) => handleDigitKeyDown(index, event)}
                  onPaste={(event) => handleDigitPaste(index, event)}
                  disabled={busy}
                  autoFocus={index === 0}
                />
              ))}
            </div>
            <button type="submit" disabled={busy || code.length !== CODE_LENGTH}>
              {phase.kind === "verifying" || phase.kind === "redirecting" ? "Signing in..." : "Sign in"}
            </button>
            <button type="button" className={styles.secondaryButton} disabled={busy} onClick={useDifferentEmail}>
              Use a different email
            </button>
          </form>
        )}

        {info && (
          <p className={styles.message} role="status">
            {info}
          </p>
        )}
        {error && (
          <p className={`${styles.message} ${styles.messageError}`} role="alert">
            {error}
          </p>
        )}
      </section>
    </main>
  );
}
