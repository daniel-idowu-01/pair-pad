"use client";

import { Suspense, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Space_Grotesk, JetBrains_Mono } from "next/font/google";
import { signOut, useSession } from "next-auth/react";
import { nanoid } from "nanoid";
import { DISPLAY_LANGUAGES, isExecutable, isProLanguage } from "@/lib/languages";
import {
  getServerThemeSnapshot,
  getThemeSnapshot,
  saveTheme,
  subscribeToTheme,
} from "@/lib/theme";
import RoomDemo, { ChatPane, CodeLines, FINAL, OutputPane, VideoTiles } from "./RoomDemo";
import NeuralBackground from "./NeuralBackground";
import Logo from "./Logo";
import UpgradeNotice from "./UpgradeNotice";
import styles from "./landing.module.css";

const displaySans = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-landing-sans",
});

const codeMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-landing-mono",
});

const FEATURES = [
  {
    title: "Everyone's cursor, with a name on it",
    body: "You see exactly where your partner is typing, as they type it. No screen share lag, no “which line?”.",
    art: (
      <CodeLines
        lines={FINAL.lines.slice(2, 7)}
        start={2}
        carets={FINAL.carets
          .filter((c) => c.who === "sam")
          .concat({ who: "tolu", name: "Tolu", line: 3, col: 12 })}
      />
    ),
  },
  {
    title: "Run it once. Everyone sees the result.",
    body: "Press Run and the code executes in an isolated sandbox. The output, the exit code and who ran it show up for the whole room.",
    art: (
      <>
        <CodeLines lines={FINAL.lines.slice(-1)} start={FINAL.lines.length - 1} />
        <OutputPane out={FINAL.out} />
      </>
    ),
  },
  {
    title: "Talk it through without leaving",
    body: "Chat and video live in the same room as the code, so the conversation stays next to the thing you're talking about.",
    art: (
      <>
        <VideoTiles />
        <ChatPane msgs={FINAL.msgs.slice(2)} />
      </>
    ),
  },
];

const FREE_FEATURES = [
  "Rooms with no signup",
  "JavaScript and Python run live",
  "Chat and video in the room",
  "Up to 5 people per room",
  "Rooms reset when everyone leaves",
];

const PRO_FEATURES = [
  "Everything in Free",
  "TypeScript, Java, C#, C++, C, Go, Rust, Ruby and PHP run live",
  "No limit on people per room",
  "View-only links for spectators",
  "Rooms stay in “My rooms” for good",
];

const FREE_RUNNABLE = DISPLAY_LANGUAGES.filter((l) => isExecutable(l.id) && !isProLanguage(l.id)).length;
const NUMBER_WORDS = ["None", "One", "Two", "Three", "Four"];

function ThemeIcon({ theme }: { theme: "dark" | "light" }) {
  return theme === "dark" ? (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
    </svg>
  );
}

export default function Home() {
  const router = useRouter();
  const [joinId, setJoinId] = useState("");
  const theme = useSyncExternalStore(subscribeToTheme, getThemeSnapshot, getServerThemeSnapshot);
  const { data: session, status: sessionStatus } = useSession();
  const signedIn = sessionStatus === "authenticated" && !!session?.user;
  const isPro = session?.user?.plan === "pro";
  const [checkingOut, setCheckingOut] = useState(false);

  function toggleTheme() {
    saveTheme(theme === "dark" ? "light" : "dark");
  }

  function handleNewRoom() {
    router.push(`/room/${nanoid(8)}`);
  }

  function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    const id = joinId.trim();
    if (id) router.push(`/room/${encodeURIComponent(id)}`);
  }

  async function handleUpgrade() {
    if (!session?.user) {
      router.push("/sign-in?callbackUrl=/");
      return;
    }
    setCheckingOut(true);
    try {
      const res = await fetch("/api/paystack/checkout", { method: "POST" });
      const data = await res.json();
      if (res.ok && data.url) {
        window.location.href = data.url;
      } else {
        setCheckingOut(false);
      }
    } catch {
      setCheckingOut(false);
    }
  }

  return (
    <div className={`${styles.page} ${displaySans.variable} ${codeMono.variable}`} data-theme={theme}>
      <NeuralBackground theme={theme} />
      <header className={styles.header}>
        <Link className={styles.brand} href="/">
          <Logo className={styles.brandLogo} />
        </Link>
        <nav className={styles.nav}>
          <a className={styles.navLink} href="#pricing">
            Pricing
          </a>
          {signedIn && (
            <a className={styles.navLink} href="/rooms">
              My rooms
            </a>
          )}
          <button
            type="button"
            className={styles.iconButton}
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
          >
            <ThemeIcon theme={theme} />
          </button>
          {signedIn ? (
            <button type="button" className={styles.navLink} onClick={() => signOut()}>
              Sign out
            </button>
          ) : (
            sessionStatus !== "loading" && (
              <button type="button" className={styles.navLink} onClick={() => router.push("/sign-in")}>
                Sign in
              </button>
            )
          )}
        </nav>
      </header>

      <Suspense fallback={null}>
        <UpgradeNotice />
      </Suspense>

      <main>
        <section className={styles.hero}>
          <h1 className={styles.heroTitle}>
            Write code together,
            <br />
            then run it.
          </h1>
          <p className={styles.heroSubtitle}>
            Open a room, send the link, and edit the same file with live cursors. Run it in a sandbox and everyone
            sees the output. No account needed.
          </p>
          <div className={styles.heroActions}>
            <button type="button" className={styles.primaryButton} onClick={handleNewRoom}>
              Start a room
            </button>
            <form className={styles.joinForm} onSubmit={handleJoin}>
              <label className={styles.srOnly} htmlFor="join-room">
                Room code
              </label>
              <input
                id="join-room"
                placeholder="Room code"
                value={joinId}
                onChange={(e) => setJoinId(e.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
              <button type="submit" disabled={!joinId.trim()}>
                Join
              </button>
            </form>
          </div>
          <p className={styles.heroNote}>Free · no signup · up to 5 people per room</p>
        </section>

        <RoomDemo />

        <section className={styles.features}>
          {FEATURES.map((feature) => (
            <div key={feature.title} className={styles.feature}>
              <div className={styles.featureText}>
                <h2 className={styles.sectionTitle}>{feature.title}</h2>
                <p className={styles.sectionBody}>{feature.body}</p>
              </div>
              <div className={styles.featureArt} aria-hidden>
                {feature.art}
              </div>
            </div>
          ))}
        </section>

        <section className={styles.langSection}>
          <h2 className={styles.sectionTitle}>
            Highlighting for {DISPLAY_LANGUAGES.length} languages. {NUMBER_WORDS[FREE_RUNNABLE] ?? FREE_RUNNABLE} run
            free.
          </h2>
          <ul className={styles.langList}>
            {DISPLAY_LANGUAGES.map((lang) => {
              const runs = isExecutable(lang.id);
              const pro = isProLanguage(lang.id);
              return (
                <li key={lang.id} className={styles.langChip} data-runs={runs && !pro ? "" : undefined}>
                  {lang.label}
                  {runs && <span className={styles.langTag}>{pro ? "runs on Pro" : "runs free"}</span>}
                </li>
              );
            })}
          </ul>
        </section>

        <section className={styles.pricingSection} id="pricing">
          <h2 className={`${styles.sectionTitle} ${styles.centered}`}>Free to pair. Pro keeps the room.</h2>
          <p className={`${styles.sectionBody} ${styles.centered}`}>
            Every room is free to create and join. Pro adds languages, bigger rooms and history.
          </p>
          <div className={styles.pricingCards}>
            <div className={styles.priceCard}>
              <span className={styles.planName}>Free</span>
              <span className={styles.priceAmount}>₦0</span>
              <ul className={styles.featureList}>
                {FREE_FEATURES.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
              <button type="button" className={styles.primaryButton} onClick={handleNewRoom}>
                Start a room
              </button>
            </div>
            <div className={`${styles.priceCard} ${styles.priceCardPro}`}>
              <span className={styles.planName}>Pro</span>
              <span className={styles.priceAmount}>
                ₦15,000<span className={styles.pricePeriod}>/month</span>
              </span>
              <ul className={styles.featureList}>
                {PRO_FEATURES.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={handleUpgrade}
                disabled={isPro || checkingOut}
              >
                {isPro ? "You're on Pro" : checkingOut ? "Redirecting…" : "Upgrade to Pro"}
              </button>
            </div>
          </div>
        </section>

        <section className={styles.finalSection}>
          <h2 className={styles.finalTitle}>Your room is one click away.</h2>
          <button type="button" className={styles.primaryButton} onClick={handleNewRoom}>
            Start a room
          </button>
        </section>
      </main>

      <footer className={styles.footer}>
        <Logo className={styles.footerLogo} />
        <span>&copy; {new Date().getFullYear()} pair pad</span>
      </footer>
    </div>
  );
}
