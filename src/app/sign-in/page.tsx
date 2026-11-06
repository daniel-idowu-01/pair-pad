"use client";

import { useMemo, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from "react";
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
  const [codeDigits, setCodeDigits] = useState<string[]>(Array(6).fill(""));
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const isSubmittingRef = useRef(false);
  const code = codeDigits.join("");

  function focusOtpInput(index: number) {
    requestAnimationFrame(() => otpInputRefs.current[index]?.focus());
  }

  function fillCode(startIndex: number, value: string) {
    const digits = value.replace(/\D/g, "").slice(0, 6 - startIndex).split("");
    if (digits.length === 0) return;

    const next = [...codeDigits];
    digits.forEach((digit, offset) => {
      next[startIndex + offset] = digit;
    });
    setCodeDigits(next);
    focusOtpInput(Math.min(startIndex + digits.length, 5));
    if (next.every(Boolean)) void submitCode(next.join(""));
  }

  function handleDigitChange(index: number, value: string) {
    const digits = value.replace(/\D/g, "");
    if (digits.length > 1) {
      fillCode(index, digits);
      return;
    }

    const next = [...codeDigits];
    next[index] = digits;
    setCodeDigits(next);
    if (digits && index < 5) focusOtpInput(index + 1);
    if (next.every(Boolean)) void submitCode(next.join(""));
  }

  function handleDigitKeyDown(index: number, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Backspace" && !codeDigits[index] && index > 0) {
      focusOtpInput(index - 1);
    }
    if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      focusOtpInput(index - 1);
    }
    if (event.key === "ArrowRight" && index < 5) {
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
      setCodeDigits(Array(6).fill(""));
      setMessage(`We sent a six-digit code to ${email.trim().toLowerCase()}.`);
    } catch {
      setMessage("We could not send a code. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(submittedCode: string) {
    if (submittedCode.length !== 6 || isSubmittingRef.current) return;

    isSubmittingRef.current = true;
    setBusy(true);
    setMessage("");

    try {
      const result = await signIn("email-otp", {
        email,
        code: submittedCode,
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
      isSubmittingRef.current = false;
    }
  }

  async function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submitCode(code);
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
            <span className={styles.codeLabel}>Six-digit code</span>
            <div className={styles.otpInputs} role="group" aria-label="Six-digit sign-in code">
              {codeDigits.map((digit, index) => (
                <input
                  key={index}
                  ref={(element) => {
                    otpInputRefs.current[index] = element;
                  }}
                  className={styles.otpInput}
                  aria-label={`Digit ${index + 1} of 6`}
                  inputMode="numeric"
                  autoComplete={index === 0 ? "one-time-code" : "off"}
                  maxLength={6}
                  value={digit}
                  onChange={(event) => handleDigitChange(index, event.target.value)}
                  onKeyDown={(event) => handleDigitKeyDown(index, event)}
                  onPaste={(event) => handleDigitPaste(index, event)}
                  disabled={busy}
                  autoFocus={index === 0}
                />
              ))}
            </div>
            <button type="submit" disabled={busy || code.length !== 6}>{busy ? "Signing in..." : "Sign in"}</button>
            <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => {
              setStep("email");
              setCodeDigits(Array(6).fill(""));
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
