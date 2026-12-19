"use client";

import Link from "next/link";
import { useState } from "react";
import { DISPLAY_LANGUAGES, isExecutable, isProLanguage } from "@/lib/languages";
import {
  ChatPane,
  CodeLines,
  FREE_FEATURES,
  OutputPane,
  PEOPLE,
  PRO_FEATURES,
  RoomBar,
  RoomFrame,
  SCENE_END,
  ThemeIcon,
  VideoTiles,
  fontVars,
  proLabel,
  scene,
  useLanding,
  usePlayback,
  type Landing,
} from "./shared";
import s from "./pf.module.css";

function Demo() {
  const t = usePlayback(SCENE_END);
  const sc = scene(t);
  return (
    <>
      <div aria-hidden>
        <RoomFrame
          className={s.demoRoom}
          bar={<RoomBar roomId="k3f9x2qa" people={PEOPLE} lang="Python" pressed={sc.pressed} />}
          editor={<CodeLines lines={sc.lines} carets={sc.carets} lang="python" />}
          output={<OutputPane out={sc.out} />}
          chat={<ChatPane msgs={sc.msgs} people={2} />}
        />
      </div>
      <p className={s.srOnly}>
        A pair pad room: Sam types a one-pass two_sum in Python while Tolu watches, Tolu runs it, the output [0, 1]
        appears for both, and they chat beside the code.
      </p>
      <div className={s.demoFoot} data-done={sc.done ? "" : undefined}>
        <span>Tolu and Sam in one room. Everyone you invite sees this.</span>
      </div>
    </>
  );
}

function DemoWithReplay() {
  const [run, setRun] = useState(0);
  return (
    <div className={s.demo}>
      <Demo key={run} />
      <button type="button" className={s.replay} onClick={() => setRun((r) => r + 1)}>
        ↻ Replay
      </button>
    </div>
  );
}

function JoinForm({ l }: { l: Landing }) {
  return (
    <form className={s.join} onSubmit={l.join}>
      <label className={s.srOnly} htmlFor="pf-join">
        Room code
      </label>
      <input
        id="pf-join"
        placeholder="Room code"
        value={l.joinId}
        onChange={(e) => l.setJoinId(e.target.value)}
        autoComplete="off"
        spellCheck={false}
      />
      <button type="submit" disabled={!l.joinId.trim()}>
        Join
      </button>
    </form>
  );
}

const ROWS = [
  {
    title: "Everyone's cursor, with a name on it",
    body: "You see exactly where your partner is typing, as they type it. No screen share lag, no “which line?”.",
    art: "cursors",
  },
  {
    title: "Run it once. Everyone sees the result.",
    body: "Press Run and the code executes in an isolated sandbox. The output, the exit code and who ran it show up for the whole room.",
    art: "output",
  },
  {
    title: "Talk it through without leaving",
    body: "Chat and video live in the same room as the code, so the conversation stays next to the thing you're talking about.",
    art: "chat",
  },
] as const;

function RowArt({ art }: { art: (typeof ROWS)[number]["art"] }) {
  const end = scene(SCENE_END);
  if (art === "cursors")
    return (
      <div className={s.crop} aria-hidden>
        <CodeLines lines={end.lines.slice(2, 7)} start={2} carets={end.carets.filter((c) => c.who === "sam").concat({ who: "tolu", name: "Tolu", line: 3, col: 12 })} lang="python" />
      </div>
    );
  if (art === "output")
    return (
      <div className={s.crop} aria-hidden>
        <CodeLines lines={end.lines.slice(-1)} start={end.lines.length - 1} carets={[]} lang="python" />
        <OutputPane out={end.out} />
      </div>
    );
  return (
    <div className={s.crop} aria-hidden>
      <VideoTiles />
      <ChatPane msgs={end.msgs.slice(2)} />
    </div>
  );
}

export default function ProductFirst() {
  const l = useLanding();
  const runnableFree = DISPLAY_LANGUAGES.filter((x) => isExecutable(x.id) && !isProLanguage(x.id)).length;

  return (
    <div className={`${fontVars} ${s.page}`} data-theme={l.theme}>
      <header className={s.header}>
        <Link className={s.brand} href="/">
          <span className={s.brandDot} />
          pair pad
        </Link>
        <nav className={s.nav}>
          <a className={s.navLink} href="#pf-pricing">
            Pricing
          </a>
          {l.signedIn && (
            <a className={s.navLink} href="/rooms">
              My rooms
            </a>
          )}
          <button type="button" className={s.iconBtn} onClick={l.toggleTheme} aria-label={`Switch to ${l.theme === "dark" ? "light" : "dark"} mode`}>
            <ThemeIcon theme={l.theme} />
          </button>
          {l.signedIn ? (
            <button type="button" className={s.navLink} onClick={l.signOut}>
              Sign out
            </button>
          ) : (
            !l.sessionLoading && (
              <button type="button" className={s.navLink} onClick={l.signIn}>
                Sign in
              </button>
            )
          )}
        </nav>
      </header>

      <main>
        <section className={s.hero}>
          <h1 className={s.h1}>
            Write code together,
            <br />
            then run it.
          </h1>
          <p className={s.sub}>
            Open a room, send the link, and edit the same file with live cursors. Run it in a sandbox and everyone
            sees the output. No account needed.
          </p>
          <div className={s.actions}>
            <button type="button" className={s.primary} onClick={l.newRoom}>
              Start a room
            </button>
            <JoinForm l={l} />
          </div>
          <p className={s.note}>Free · no signup · up to 5 people per room</p>
        </section>

        <DemoWithReplay />

        <section className={s.rows}>
          {ROWS.map((r) => (
            <div key={r.title} className={s.row}>
              <div className={s.rowText}>
                <h2 className={s.h2}>{r.title}</h2>
                <p className={s.p}>{r.body}</p>
              </div>
              <RowArt art={r.art} />
            </div>
          ))}
        </section>

        <section className={s.langs}>
          <h2 className={s.h2}>
            Highlighting for {DISPLAY_LANGUAGES.length} languages. {runnableFree === 2 ? "Two" : runnableFree} run free.
          </h2>
          <ul className={s.chips}>
            {DISPLAY_LANGUAGES.map((lang) => {
              const runs = isExecutable(lang.id);
              const pro = isProLanguage(lang.id);
              return (
                <li key={lang.id} className={s.chip} data-runs={runs && !pro ? "" : undefined}>
                  {lang.label}
                  {runs && <span className={s.chipTag}>{pro ? "runs on Pro" : "runs free"}</span>}
                </li>
              );
            })}
          </ul>
        </section>

        <section className={s.pricing} id="pf-pricing">
          <h2 className={`${s.h2} ${s.center}`}>Free to pair. Pro keeps the room.</h2>
          <p className={`${s.p} ${s.center}`}>Every room is free to create and join. Pro adds languages, bigger rooms and history.</p>
          <div className={s.cards}>
            <div className={s.card}>
              <span className={s.planName}>Free</span>
              <span className={s.price}>₦0</span>
              <ul className={s.list}>
                {FREE_FEATURES.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
              <button type="button" className={s.primary} onClick={l.newRoom}>
                Start a room
              </button>
            </div>
            <div className={`${s.card} ${s.cardPro}`}>
              <span className={s.planName}>Pro</span>
              <span className={s.price}>
                ₦15,000<span className={s.per}>/month</span>
              </span>
              <ul className={s.list}>
                {PRO_FEATURES.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
              <button type="button" className={s.secondary} onClick={l.upgrade} disabled={l.isPro || l.checkingOut}>
                {proLabel(l)}
              </button>
            </div>
          </div>
        </section>

        <section className={s.final}>
          <h2 className={s.finalTitle}>Your room is one click away.</h2>
          <button type="button" className={s.primary} onClick={l.newRoom}>
            Start a room
          </button>
        </section>
      </main>

      <footer className={s.footer}>
        <span>pair pad</span>
        <span>© {new Date().getFullYear()} pair pad</span>
      </footer>
    </div>
  );
}
