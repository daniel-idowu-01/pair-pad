"use client";

import Link from "next/link";
import { Instrument_Serif } from "next/font/google";
import { DISPLAY_LANGUAGES, SUPPORTED_LANGUAGES } from "@/lib/languages";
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
  VideoTiles,
  fontVars,
  proLabel,
  scene,
  useLanding,
} from "./shared";
import s from "./ed.module.css";

const serif = Instrument_Serif({ subsets: ["latin"], weight: "400", style: ["normal", "italic"], variable: "--font-serif" });

// Editorial shows the finished moment, not the process: one still frame, no autoplay.
const END = scene(SCENE_END);

const CHAPTERS = [
  {
    n: "I",
    title: "Same file, same moment.",
    body: "Each person gets a named cursor. You watch the code take shape instead of asking someone to scroll up, and nobody waits for a screen share to catch up.",
    fig: "Fig. 2: Sam's cursor mid-edit, Tolu's two lines up.",
    art: (
      <CodeLines
        lines={END.lines.slice(2, 7)}
        start={2}
        carets={END.carets.filter((c) => c.who === "sam").concat({ who: "tolu", name: "Tolu", line: 3, col: 12 })}
        lang="python"
      />
    ),
  },
  {
    n: "II",
    title: "Run it where everyone can see.",
    body: "Code runs in an isolated sandbox, and the result lands in front of the whole room with who ran it and how it exited. JavaScript and Python run on Free.",
    fig: "Fig. 3: One run, visible to the room.",
    art: (
      <>
        <CodeLines lines={END.lines.slice(-1)} start={END.lines.length - 1} lang="python" />
        <OutputPane out={END.out} />
      </>
    ),
  },
  {
    n: "III",
    title: "Talk without switching tabs.",
    body: "Chat and video sit beside the editor. The conversation stays next to the code it's about, and the link is the only invite anyone needs.",
    fig: "Fig. 4: The call and the chat, in the room.",
    art: (
      <>
        <VideoTiles />
        <ChatPane msgs={END.msgs.slice(2)} />
      </>
    ),
  },
];

export default function Editorial() {
  const l = useLanding();

  return (
    <div className={`${fontVars} ${serif.variable} ${s.page}`} data-theme={l.theme}>
      <header className={s.header}>
        <Link className={s.brand} href="/">
          pair pad
        </Link>
        <nav className={s.nav}>
          <a href="#ed-pricing">Pricing</a>
          {l.signedIn && <a href="/rooms">My rooms</a>}
          <button type="button" onClick={l.toggleTheme} aria-label={`Switch to ${l.theme === "dark" ? "light" : "dark"} mode`}>
            {l.theme === "dark" ? "Light" : "Dark"}
          </button>
          {l.signedIn ? (
            <button type="button" onClick={l.signOut}>
              Sign out
            </button>
          ) : (
            !l.sessionLoading && (
              <button type="button" onClick={l.signIn}>
                Sign in
              </button>
            )
          )}
        </nav>
      </header>

      <main>
        <section className={s.hero}>
          <p className={s.kicker}>A shared code editor that runs your code</p>
          <h1 className={s.h1}>
            Two people, one file,
            <br />
            and the code <em>actually runs.</em>
          </h1>
          <div className={s.heroRow}>
            <p className={s.lede}>
              Pair pad gives you a room with a link. Whoever opens it edits the same file with you, sees your cursor,
              and sees the output when you press Run. Nobody installs anything or makes an account.
            </p>
            <div className={s.heroActions}>
              <button type="button" className={s.ink} onClick={l.newRoom}>
                Start a room
              </button>
              <form className={s.joinLine} onSubmit={l.join}>
                <label htmlFor="ed-join">Have a code?</label>
                <input
                  id="ed-join"
                  value={l.joinId}
                  onChange={(e) => l.setJoinId(e.target.value)}
                  placeholder="k3f9x2qa"
                  autoComplete="off"
                  spellCheck={false}
                />
                <button type="submit" disabled={!l.joinId.trim()}>
                  Join →
                </button>
              </form>
            </div>
          </div>
        </section>

        <figure className={s.figure}>
          <div aria-hidden>
            <RoomFrame
              className={s.figRoom}
              bar={<RoomBar roomId="k3f9x2qa" people={PEOPLE} lang="Python" />}
              editor={<CodeLines lines={END.lines} carets={END.carets} lang="python" />}
              output={<OutputPane out={END.out} />}
              chat={<ChatPane msgs={END.msgs} people={2} />}
            />
          </div>
          <figcaption className={s.caption}>
            Fig. 1: Sam and Tolu in room k3f9x2qa. Sam rewrote two_sum in one pass; Tolu ran it.
          </figcaption>
        </figure>

        <div className={s.chapters}>
          {CHAPTERS.map((c) => (
            <section key={c.n} className={s.chapter}>
              <span className={s.num}>{c.n}.</span>
              <div className={s.chText}>
                <h2 className={s.h2}>{c.title}</h2>
                <p className={s.p}>{c.body}</p>
              </div>
              <figure className={s.smallFig}>
                <div className={s.crop} aria-hidden>
                  {c.art}
                </div>
                <figcaption className={s.caption}>{c.fig}</figcaption>
              </figure>
            </section>
          ))}
        </div>

        <section className={s.pricing} id="ed-pricing">
          <h2 className={s.h2Big}>
            Free to pair. <em>Pro keeps the room.</em>
          </h2>
          <div className={s.plans}>
            <div className={s.plan}>
              <div className={s.planHead}>
                <span className={s.planName}>Free</span>
                <span className={s.planPrice}>₦0</span>
              </div>
              <ul className={s.list}>
                {FREE_FEATURES.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
              <button type="button" className={s.ink} onClick={l.newRoom}>
                Start a room
              </button>
            </div>
            <div className={s.plan}>
              <div className={s.planHead}>
                <span className={s.planName}>Pro</span>
                <span className={s.planPrice}>
                  ₦15,000 <small>a month</small>
                </span>
              </div>
              <ul className={s.list}>
                {PRO_FEATURES.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
              <button type="button" className={s.outline} onClick={l.upgrade} disabled={l.isPro || l.checkingOut}>
                {proLabel(l)}
              </button>
            </div>
          </div>
        </section>
      </main>

      <footer className={s.footer}>
        <p className={s.colophon}>
          <em>Colophon.</em> Pair pad syncs edits with Yjs, edits in Monaco, and runs code in Docker sandboxes. It
          highlights {DISPLAY_LANGUAGES.length} languages and runs {SUPPORTED_LANGUAGES.length} of them.
        </p>
        <span>© {new Date().getFullYear()} pair pad</span>
      </footer>
    </div>
  );
}
