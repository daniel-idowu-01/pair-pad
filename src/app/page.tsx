"use client";

import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Space_Grotesk, JetBrains_Mono } from "next/font/google";
import { signOut, useSession } from "next-auth/react";
import { nanoid } from "nanoid";
import { DISPLAY_LANGUAGES, isExecutable, isProLanguage } from "@/lib/languages";
import Reveal from "./Reveal";
import styles from "./landing.module.css";

// This page's own font pair, distinct from the Geist Sans/Mono the rest of
// the app uses - scoped to this route only, /room and /rooms are unaffected.
const displaySans = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-landing-sans",
});

const terminalMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-landing-mono",
});

const SURFACE = ["editor", "execution", "presence", "chat", "video", "history"];

const SIGNALS = [
  "yjs.synced",
  "monaco.mounted",
  "docker.sandboxed",
  "ws.connected",
  "mongo.persisted",
  "awareness.live",
  "chat.enabled",
  "webrtc.mesh",
];

const STEPS_AFTER = [
  {
    title: "Create or join a room",
    body: "A link is the only invite you need - no account, no install.",
  },
  {
    title: "Code and run together",
    body: "Edits, cursors, and execution output sync instantly through one shared session.",
  },
  {
    title: "Talk it through",
    body: "Drop into chat or a video call without ever leaving the room.",
  },
];

const STEPS_START = [
  {
    title: "Open a link or make one",
    body: "Landing here is the only step - a room exists the moment you create it.",
  },
  {
    title: "Choose how you show up",
    body: "Pick a display name on the spot, or sign in with email for a persistent identity.",
  },
  {
    title: "Start pairing",
    body: "Type, run code, chat, or hop on a call - together, in real time.",
  },
];

const PLANS = [
  {
    id: "free",
    name: "Free",
    price: "₦0",
    period: null,
    tagline: "Everything you need to pair right now.",
    features: [
      "Anonymous rooms, no signup",
      "Live JavaScript & Python execution",
      "In-room chat and video calls",
      "Up to 5 collaborators per room",
      "Rooms reset after everyone leaves",
    ],
    cta: "start free",
    note: null as string | null,
  },
  {
    id: "pro",
    name: "Pro",
    price: "₦15,000",
    period: "/mo",
    tagline: "For bigger rooms and the ones you want back.",
    features: [
      "Everything in Free",
      "Live TypeScript, Java, C#, C++, C, Go, Rust, Ruby & PHP execution",
      "Unlimited collaborators per room",
      "View-only spectator links",
      `Unlimited saved rooms - "My rooms" history never expires`,
    ],
    cta: "upgrade to pro",
    note: null as string | null,
  },
] as const;

const THEME_STORAGE_KEY = "pair-pad-theme";
const THEME_CHANGE_EVENT = "pair-pad-theme-change";

type Theme = "dark" | "light";

function getStoredTheme(): Theme {
  return window.localStorage.getItem(THEME_STORAGE_KEY) === "light" ? "light" : "dark";
}

function getServerTheme(): Theme {
  return "dark";
}

function subscribeToTheme(onChange: () => void) {
  const handleStorageChange = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY || event.key === null) onChange();
  };
  window.addEventListener(THEME_CHANGE_EVENT, onChange);
  window.addEventListener("storage", handleStorageChange);
  return () => {
    window.removeEventListener(THEME_CHANGE_EVENT, onChange);
    window.removeEventListener("storage", handleStorageChange);
  };
}

export default function Home() {
  const router = useRouter();
  const [joinId, setJoinId] = useState("");
  const theme = useSyncExternalStore(subscribeToTheme, getStoredTheme, getServerTheme);
  const { data: session, status: sessionStatus } = useSession();
  const signedIn = sessionStatus === "authenticated" && !!session?.user;
  const isPro = session?.user?.plan === "pro";
  const [checkingOut, setCheckingOut] = useState(false);

  function toggleTheme() {
    const nextTheme = theme === "dark" ? "light" : "dark";
    window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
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
    <div
      className={`${styles.page} ${displaySans.variable} ${terminalMono.variable}`}
      data-theme={theme}
    >
      <div className={styles.bgGrid} aria-hidden />
      <div className={styles.bgGlow} aria-hidden />

      <header className={styles.header}>
        <div className={styles.brand}>
          <span className={styles.logoMark}>{"</>"}</span>
          <span className={styles.brandName}>pair pad</span>
        </div>
        <nav className={styles.headerNav}>
          <span className={styles.statusDot} />
          <span className={styles.statusText}>live</span>
          <span className={styles.navSep}>::</span>
          <button
            className={styles.themeToggle}
            type="button"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            aria-pressed={theme === "light"}
          >
            {theme === "dark" ? "light mode" : "dark mode"}
          </button>
          <span className={styles.navSep}>::</span>
          {signedIn ? (
            <>
              <a className={styles.navLink} href="/rooms">
                my rooms
              </a>
              <span className={styles.navSep}>::</span>
              <button className={styles.navLinkButton} onClick={() => signOut()}>
                sign out
              </button>
            </>
          ) : (
            sessionStatus !== "loading" && (
              <button className={styles.navLinkButton} onClick={() => router.push("/sign-in")}>
                sign in
              </button>
            )
          )}
        </nav>
      </header>

      <section className={styles.hero}>
        <div className={styles.heroCopy}>
          <h1 className={styles.heroTitle}>
            <span className={styles.heroTitleMuted}>Code together</span>
            <span>and run it</span>
            <span>live, in a</span>
            <span>real sandbox.</span>
          </h1>
          <p className={styles.heroSubtitle}>
            Pair pad is a real-time collaborative editor: shared cursors, live sandboxed code
            execution, in-room chat and video - all inside a room anyone can join with a link.
            No account required.
          </p>
          <div className={styles.heroActions}>
            <button className={styles.primaryButton} onClick={handleNewRoom}>
              new room <span aria-hidden>→</span>
            </button>
          </div>
        </div>

        <div className={styles.heroPanelWrap}>
          <Reveal className={styles.heroPanel} delay={80}>
            <div className={styles.panelHeader}>
              <span className={styles.panelLabel}>start a session</span>
              <span className={styles.readyBadge}>
                <span className={styles.readyDot} /> ready
              </span>
            </div>

            <div className={styles.panelCommandRow}>
              <span className={styles.prompt}>&gt;</span>
              <span className={styles.commandText}>pairpad new-room</span>
              <button className={styles.panelRunButton} onClick={handleNewRoom} aria-label="Create a new room">
                →
              </button>
            </div>
            <form className={styles.panelCommandRow} onSubmit={handleJoin}>
              <span className={styles.prompt}>&gt;</span>
              <input
                className={styles.panelJoinInput}
                placeholder="pairpad join <code>"
                value={joinId}
                onChange={(e) => setJoinId(e.target.value)}
              />
              <button
                className={styles.panelRunButton}
                type="submit"
                disabled={!joinId.trim()}
                aria-label="Join room"
              >
                →
              </button>
            </form>

            <div className={styles.panelSectionLabel}>room surface</div>
            <div className={styles.surfaceGrid}>
              {SURFACE.map((item) => (
                <span key={item} className={styles.surfaceCell}>
                  [{item}]
                </span>
              ))}
              <span className={styles.surfaceCellMore}>[+ more]</span>
            </div>

            <div className={styles.panelStats}>
              <div className={styles.statRow}>
                <span>sync_engine</span>
                <span>yjs (crdt)</span>
              </div>
              <div className={styles.statRow}>
                <span>execution</span>
                <span>javascript, python</span>
              </div>
              <div className={styles.statRow}>
                <span>languages</span>
                <span>{DISPLAY_LANGUAGES.length} highlighted</span>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      <Reveal as="div" className={styles.ticker}>
        {SIGNALS.map((signal) => (
          <span key={signal} className={styles.tickerItem}>
            <span className={styles.tickerBullet} />
            {signal}
          </span>
        ))}
      </Reveal>

      <Reveal as="section" className={styles.afterSection}>
        <div className={styles.afterLeft}>
          <span className={styles.eyebrow}>after you join</span>
          <h2 className={styles.afterTitle}>
            <span className={styles.afterTitleMuted}>Your browser</span>
            <span>becomes a</span>
            <span>pair station.</span>
          </h2>
          <p className={styles.afterDesc}>
            Pair pad keeps the important parts visible: who&apos;s typing, what&apos;s running,
            and what everyone&apos;s saying - all inside one shared room.
          </p>
        </div>
        <div className={styles.stepsList}>
          {STEPS_AFTER.map((step, i) => (
            <div key={step.title} className={styles.stepRow}>
              <span className={styles.stepNum}>0{i + 1}</span>
              <div>
                <h3 className={styles.stepTitle}>{step.title}</h3>
                <p className={styles.stepBody}>{step.body}</p>
              </div>
            </div>
          ))}
        </div>
      </Reveal>

      <Reveal as="section" className={styles.langSection}>
        <h2 className={styles.sectionTitle}>Write in anything.</h2>
        <p className={styles.langCaption}>
          Syntax highlighting for all {DISPLAY_LANGUAGES.length} of these - JavaScript and Python
          also run for real, sandboxed, right in the room. TypeScript, Java, C#, C++, C, Go, Rust, Ruby and PHP run too, on Pro.
        </p>
        <div className={styles.langGrid}>
          {DISPLAY_LANGUAGES.map((lang) => {
            const executable = isExecutable(lang.id) || lang?.id == "html";
            return (
              <div
                key={lang.id}
                className={executable ? `${styles.langCell} ${styles.langCellExecutable}` : styles.langCell}
              >
                <span className={styles.langGlyph}>{lang.label.slice(0, 2).toUpperCase()}</span>
                <span className={styles.langLabel}>{lang.label}</span>
                {executable && (
                  <span className={styles.langBadge}>
                    {isProLanguage(lang.id)? "runs live · pro" : "runs live"}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </Reveal>

      <Reveal as="section" className={styles.waysSection}>
        <div className={styles.waysHeader}>
          <h2 className={styles.sectionTitle}>Two ways in.</h2>
          <p className={styles.waysSubtitle}>
            Move straight to a shared room without setting anything up first. Start anonymous, or
            sign in to keep track of every room you&apos;ve visited.
          </p>
        </div>
        <div className={styles.waysCards}>
          <div className={styles.wayCard}>
            <span className={styles.wayEyebrow}>no account</span>
            <h3 className={styles.wayTitle}>Just start typing</h3>
            <p className={styles.wayBody}>
              Create a room, pick a name (or get a random one), and share the link. Nothing to
              install, nothing to remember.
            </p>
            <ul className={styles.wayList}>
              <li>Instant room, no signup</li>
              <li>The link itself is the only key</li>
              <li>Up to 5 collaborators per room</li>
            </ul>
          </div>
          <div className={styles.wayCard}>
            <span className={styles.wayEyebrow}>sign in with email</span>
            <h3 className={styles.wayTitle}>Unlock the Pro side of a room</h3>
            <p className={styles.wayBody}>
              Signing in lifts the collaborator cap on any room you touch, unlocks read-only
              spectator links, and starts keeping that room in your &quot;My rooms&quot; history.
            </p>
            <ul className={styles.wayList}>
              <li>Unlimited collaborators</li>
              <li>View-only spectator links</li>
              <li>&quot;My rooms&quot; history dashboard</li>
            </ul>
          </div>
        </div>
        <div className={styles.waysSteps}>
          {STEPS_START.map((step, i) => (
            <div key={step.title} className={styles.waysStep}>
              <span className={styles.waysStepNum}>0{i + 1}</span>
              <h4 className={styles.waysStepTitle}>{step.title}</h4>
              <p className={styles.waysStepBody}>{step.body}</p>
            </div>
          ))}
        </div>
      </Reveal>

      <Reveal as="section" className={styles.pricingSection}>
        <div className={styles.pricingHeader}>
          <h2 className={styles.sectionTitle}>Free to pair. ₦15,000/mo to remember.</h2>
          <p className={styles.pricingSubtitle}>
            Every room is free to create and join, no matter what. Pro just keeps your history
            around after the room empties out.
          </p>
        </div>
        <div className={styles.pricingCards}>
          {PLANS.map((plan) => (
            <div
              key={plan.id}
              className={plan.id === "pro" ? `${styles.priceCard} ${styles.priceCardHighlight}` : styles.priceCard}
            >
              <span className={styles.wayEyebrow}>{plan.name}</span>
              <div className={styles.priceAmount}>
                {plan.price}
                {plan.period && <span className={styles.pricePeriod}>{plan.period}</span>}
              </div>
              <p className={styles.priceTagline}>{plan.tagline}</p>
              <ul className={styles.wayList}>
                {plan.features.map((feature) => (
                  <li key={feature}>{feature}</li>
                ))}
              </ul>
              <button
                type="button"
                className={plan.id === "pro" ? styles.priceButtonSecondary : styles.priceButtonPrimary}
                onClick={plan.id === "pro" ? handleUpgrade : handleNewRoom}
                disabled={plan.id === "pro" && (isPro || checkingOut)}
              >
                {plan.id === "pro"
                  ? isPro
                    ? "you're on pro"
                    : checkingOut
                      ? "redirecting…"
                      : plan.cta
                  : plan.cta}
              </button>
              {plan.note && <p className={styles.priceNote}>{plan.note}</p>}
            </div>
          ))}
        </div>
      </Reveal>

      <footer className={styles.footer}>
        <span className={styles.footerBrand}>pair pad</span>
        <span className={styles.footerLink}>&copy; {new Date().getFullYear()} pair pad</span>
      </footer>
    </div>
  );
}
