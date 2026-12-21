"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import styles from "./roomDemo.module.css";

/*
 * A still-life of a pair pad room for the landing page: plain HTML, not the real editor,
 * so it stays sharp, loads nothing heavy, and follows the page theme. It reads colors from
 * the landing page's tokens (--surface, --line, --c-tolu, ...).
 */

type Who = "tolu" | "sam";
type Caret = { who: Who; name: string; line: number; col: number };
type Msg = { id: number; who: Who; name: string; text: string };
type Output = {
  state: "idle" | "running" | "done";
  lines: string[];
  by?: string;
  code?: number;
  ms?: number;
};

const cursorColor = (who: Who) => ({ "--c": `var(--c-${who})` }) as CSSProperties;

/* ---------- reduced motion ---------- */

function subscribeReducedMotion(cb: () => void) {
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

function usePrefersReducedMotion() {
  return useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false
  );
}

/* ---------- syntax highlighting, just enough for the Python sample ---------- */

const KEYWORDS = new Set(["def", "for", "in", "if", "return"]);
const BUILTINS = new Set(["print", "enumerate"]);
const TOKEN = /(#.*$|"[^"]*"?|'[^']*'?|\b\d+\b|\b[A-Za-z_]\w*\b)/g;

function highlight(text: string): ReactNode[] {
  return text.split(TOKEN).map((part, i) => {
    if (i % 2 === 0) return part;
    let cls: string | undefined;
    if (part.startsWith("#")) cls = styles.synCom;
    else if (/^["']/.test(part)) cls = styles.synStr;
    else if (/^\d/.test(part)) cls = styles.synNum;
    else if (KEYWORDS.has(part)) cls = styles.synKw;
    else if (BUILTINS.has(part)) cls = styles.synFn;
    return cls ? (
      <span key={i} className={cls}>
        {part}
      </span>
    ) : (
      part
    );
  });
}

/* ---------- room pieces ---------- */

export function CodeLines({ lines, carets = [], start = 0 }: { lines: string[]; carets?: Caret[]; start?: number }) {
  return (
    <div className={styles.editor}>
      {lines.map((text, i) => {
        const here = carets.filter((c) => c.line === i + start).sort((a, b) => a.col - b.col);
        const parts: ReactNode[] = [];
        let from = 0;
        here.forEach((c) => {
          parts.push(
            ...highlight(text.slice(from, c.col)),
            <span key={c.who} className={styles.caret} style={cursorColor(c.who)}>
              <span className={styles.flag}>{c.name}</span>
            </span>
          );
          from = c.col;
        });
        parts.push(...highlight(text.slice(from)));
        return (
          <div className={styles.line} key={i}>
            <span className={styles.ln}>{i + 1 + start}</span>
            <span className={styles.code}>{parts}</span>
          </div>
        );
      })}
    </div>
  );
}

function RoomBar({ pressed }: { pressed: boolean }) {
  return (
    <div className={styles.bar}>
      <span className={styles.roomName}>
        <span className={styles.liveDot} />
        k3f9x2qa
      </span>
      <span className={styles.pill}>Copy link</span>
      <span className={styles.people}>
        {PEOPLE.map((p) => (
          <span key={p.who} className={styles.avatar} style={cursorColor(p.who)}>
            {p.name[0]}
          </span>
        ))}
      </span>
      <span className={styles.spacer} />
      <span className={styles.select}>Python</span>
      <span className={styles.run} data-pressed={pressed ? "" : undefined}>
        ▶ Run
      </span>
    </div>
  );
}

export function OutputPane({ out }: { out: Output }) {
  return (
    <div className={styles.output}>
      <div className={styles.outHead}>
        <span>Output</span>
        {out.state === "done" && (
          <span className={styles.outMeta}>
            run by {out.by} · <span className={styles.ok}>exit {out.code}</span> · {out.ms} ms
          </span>
        )}
      </div>
      <pre className={styles.outBody}>
        {out.state === "idle" && <span className={styles.placeholder}>Run your code to see output here.</span>}
        {out.state === "running" && <span className={styles.placeholder}>Running…</span>}
        {out.state === "done" && out.lines.join("\n")}
      </pre>
    </div>
  );
}

export function ChatPane({ msgs, header = true }: { msgs: Msg[]; header?: boolean }) {
  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs.length]);
  return (
    <div className={styles.chat}>
      {header && (
        <div className={styles.chatHead}>
          <span>Chat</span>
          <span className={styles.chatCount}>2 here</span>
        </div>
      )}
      <div className={styles.msgs} ref={listRef}>
        {msgs.map((m) => (
          <div key={m.id} className={styles.msg} style={cursorColor(m.who)}>
            <span className={styles.msgName}>{m.name}</span>
            <span className={styles.msgText}>{m.text}</span>
          </div>
        ))}
      </div>
      <div className={styles.fakeInput}>Message</div>
    </div>
  );
}

export function VideoTiles() {
  return (
    <div className={styles.tiles}>
      {(
        [
          ["tolu", "Tolu"],
          ["sam", "Sam (you)"],
        ] as const
      ).map(([who, name]) => (
        <div key={who} className={styles.tile}>
          <span className={styles.tileFace} style={cursorColor(who)}>
            {name[0]}
          </span>
          <span className={styles.tileName}>{name}</span>
        </div>
      ))}
    </div>
  );
}

/* ---------- the scripted pairing session ---------- */

const BEFORE = ["def two_sum(nums, target):", "    seen = {}", "    for i, n in enumerate(nums):"];
const TYPED = "        if target - n in seen:\n            return [seen[target - n], i]\n        seen[n] = i";
const AFTER = ["", "print(two_sum([2, 7, 11, 15], 9))"];
const INDENT = 8;

// One frame per visible keystroke; indentation arrives with the newline, like an editor's auto-indent.
const FRAMES: number[] = [];
for (let i = INDENT; i < TYPED.length; i++) {
  if (TYPED[i] === " ") {
    const lineStart = TYPED.lastIndexOf("\n", i - 1) + 1;
    if (/^ *$/.test(TYPED.slice(lineStart, i))) continue;
  }
  let k = i + 1;
  if (TYPED[i] === "\n") while (TYPED[k] === " ") k++;
  FRAMES.push(k);
}

const CHAR_MS = 32;
const TYPE_START = 700;
const TYPE_END = TYPE_START + FRAMES.length * CHAR_MS;
const TOLU_MOVES = TYPE_END + 150;
const RUN_AT = TYPE_END + 550;
const OUT_AT = RUN_AT + 700;
const MSG3_AT = OUT_AT + 700;
const MSG4_AT = MSG3_AT + 900;
const SCENE_END = MSG4_AT + 100;

const MSGS: (Msg & { at: number })[] = [
  { id: 1, at: 0, who: "tolu", name: "Tolu", text: "Can we get this under O(n²)?" },
  { id: 2, at: 350, who: "sam", name: "Sam", text: "One pass with a dict. Watch." },
  { id: 3, at: MSG3_AT, who: "tolu", name: "Tolu", text: "[0, 1], and it only walks the list once." },
  { id: 4, at: MSG4_AT, who: "sam", name: "Sam", text: "Ship it." },
];

const PEOPLE = [
  { who: "tolu" as const, name: "Tolu" },
  { who: "sam" as const, name: "Sam" },
];

/** The room as it looks `t` ms into the session. */
function scene(t: number) {
  const n = t < TYPE_START ? 0 : Math.min(FRAMES.length, Math.floor((t - TYPE_START) / CHAR_MS));
  const typed = TYPED.slice(0, n === 0 ? INDENT : FRAMES[n - 1]).split("\n");
  const lines = [...BEFORE, ...typed, ...AFTER];
  const carets: Caret[] = [
    { who: "sam", name: "Sam", line: BEFORE.length + typed.length - 1, col: typed[typed.length - 1].length },
    t < TOLU_MOVES
      ? { who: "tolu", name: "Tolu", line: 1, col: BEFORE[1].length }
      : { who: "tolu", name: "Tolu", line: lines.length - 1, col: 5 },
  ];
  const out: Output =
    t < RUN_AT
      ? { state: "idle", lines: [] }
      : t < OUT_AT
        ? { state: "running", lines: [] }
        : { state: "done", lines: ["[0, 1]"], by: "Tolu", code: 0, ms: 38 };
  return { lines, carets, out, msgs: MSGS.filter((m) => t >= m.at), pressed: t >= RUN_AT && t < RUN_AT + 180 };
}

/** The finished session, for static crops. */
export const FINAL = scene(SCENE_END);

/** Elapsed ms since mount, stopping at the end. Reduced motion shows the end at once. */
function usePlayback() {
  const reduce = usePrefersReducedMotion();
  const [t, setT] = useState(0);
  useEffect(() => {
    if (reduce) return;
    const t0 = performance.now();
    let raf = 0;
    const tick = () => {
      const e = performance.now() - t0;
      setT(Math.min(e, SCENE_END));
      if (e < SCENE_END) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [reduce]);
  return reduce ? SCENE_END : t;
}

function Playback() {
  const sc = scene(usePlayback());
  return (
    <div className={styles.room} aria-hidden>
      <RoomBar pressed={sc.pressed} />
      <div className={styles.body}>
        <div className={styles.main}>
          <div className={styles.editorWrap}>
            <CodeLines lines={sc.lines} carets={sc.carets} />
          </div>
          <OutputPane out={sc.out} />
        </div>
        <ChatPane msgs={sc.msgs} />
      </div>
    </div>
  );
}

/** The hero demo: plays once, then waits on its final frame with a Replay button. */
export default function RoomDemo() {
  const [run, setRun] = useState(0);
  return (
    <div className={styles.demo}>
      <Playback key={run} />
      <p className={styles.srOnly}>
        A pair pad room: Sam types a one-pass two_sum in Python while Tolu watches, Tolu runs it, the output [0, 1]
        appears for both, and they chat beside the code.
      </p>
      <div className={styles.demoFoot}>
        <span>Tolu and Sam in one room. Everyone you invite sees this.</span>
        <button type="button" className={styles.replay} onClick={() => setRun((r) => r + 1)}>
          ↻ Replay
        </button>
      </div>
    </div>
  );
}
