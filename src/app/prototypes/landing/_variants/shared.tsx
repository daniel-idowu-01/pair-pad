"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import { nanoid } from "nanoid";
import { Space_Grotesk, JetBrains_Mono } from "next/font/google";
import { getServerThemeSnapshot, getThemeSnapshot, saveTheme, subscribeToTheme } from "@/lib/theme";
import s from "./shared.module.css";

export const sans = Space_Grotesk({ subsets: ["latin"], variable: "--font-landing-sans" });
export const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-landing-mono" });
export const fontVars = `${sans.variable} ${mono.variable} ${s.tokens}`;

/* ---------- page actions: same behavior as the live landing page ---------- */

export function useLanding() {
  const router = useRouter();
  const theme = useSyncExternalStore(subscribeToTheme, getThemeSnapshot, getServerThemeSnapshot);
  const { data: session, status } = useSession();
  const signedIn = status === "authenticated" && !!session?.user;
  const isPro = session?.user?.plan === "pro";
  const [joinId, setJoinId] = useState("");
  const [checkingOut, setCheckingOut] = useState(false);

  return {
    theme,
    signedIn,
    isPro,
    sessionLoading: status === "loading",
    joinId,
    setJoinId,
    checkingOut,
    toggleTheme: () => saveTheme(theme === "dark" ? "light" : "dark"),
    newRoom: () => router.push(`/room/${nanoid(8)}`),
    join: (e: React.FormEvent) => {
      e.preventDefault();
      const id = joinId.trim();
      if (id) router.push(`/room/${encodeURIComponent(id)}`);
    },
    signIn: () => router.push("/sign-in"),
    signOut: () => signOut(),
    upgrade: async () => {
      if (!session?.user) {
        router.push("/sign-in?callbackUrl=/");
        return;
      }
      setCheckingOut(true);
      try {
        const res = await fetch("/api/paystack/checkout", { method: "POST" });
        const data = await res.json();
        if (res.ok && data.url) window.location.href = data.url;
        else setCheckingOut(false);
      } catch {
        setCheckingOut(false);
      }
    },
  };
}

export type Landing = ReturnType<typeof useLanding>;

export function proLabel(l: Landing) {
  if (l.isPro) return "You're on Pro";
  if (l.checkingOut) return "Redirecting…";
  return "Upgrade to Pro";
}

/* Pricing copy, reconciled: sign-in alone no longer claims Pro features. */
export const FREE_FEATURES = [
  "Rooms with no signup",
  "JavaScript and Python run live",
  "Chat and video in the room",
  "Up to 5 people per room",
  "Rooms reset when everyone leaves",
];
export const PRO_FEATURES = [
  "Everything in Free",
  "TypeScript, Java, C#, C++, C, Go, Rust, Ruby and PHP run live",
  "No limit on people per room",
  "View-only links for spectators",
  "Rooms stay in “My rooms” for good",
];

/* ---------- reduced motion ---------- */

export function usePrefersReducedMotion() {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false
  );
}

/* ---------- syntax highlighting (tiny, enough for the demo) ---------- */

const KW = new Set(["def", "for", "in", "if", "return", "const", "let", "function", "new", "while", "else", "of", "class"]);
const FN = new Set(["print", "enumerate", "console", "log", "Map", "len", "range"]);

export function highlight(text: string, lang: "python" | "javascript"): ReactNode[] {
  const re =
    lang === "python"
      ? /(#.*$|"[^"]*"?|'[^']*'?|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/g
      : /(\/\/.*$|"[^"]*"?|'[^']*'?|`[^`]*`?|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*\b)/g;
  return text.split(re).map((part, i) => {
    if (i % 2 === 0) return part;
    let cls: string | undefined;
    if (part.startsWith("#") || part.startsWith("//")) cls = s.synCom;
    else if (/^["'`]/.test(part)) cls = s.synStr;
    else if (/^\d/.test(part)) cls = s.synNum;
    else if (KW.has(part)) cls = s.synKw;
    else if (FN.has(part)) cls = s.synFn;
    return cls ? (
      <span key={i} className={cls}>
        {part}
      </span>
    ) : (
      part
    );
  });
}

/* ---------- room mock pieces ---------- */

export type Who = "sam" | "tolu" | "ada" | "you";
export type Caret = { who: Who; name: string; line: number; col: number };
export type Msg = { id: number; who: Who; name: string; text: string };
export type Output = {
  state: "idle" | "running" | "done";
  lines: { k: "out" | "err"; t: string }[];
  by?: string;
  code?: number;
  ms?: number;
};

export function CaretMark({ who, name }: { who: Who; name: string }) {
  return (
    <span className={s.caret} data-who={who}>
      <span className={s.flag}>{name}</span>
    </span>
  );
}

export function CodeLines({
  lines,
  carets = [],
  lang,
  start = 0,
}: {
  lines: string[];
  carets?: Caret[];
  lang: "python" | "javascript";
  start?: number;
}) {
  return (
    <div className={s.editor}>
      {lines.map((text, i) => {
        const here = carets.filter((c) => c.line === i + start).sort((a, b) => a.col - b.col);
        const parts: ReactNode[] = [];
        let from = 0;
        here.forEach((c) => {
          parts.push(...highlight(text.slice(from, c.col), lang), <CaretMark key={c.who} who={c.who} name={c.name} />);
          from = c.col;
        });
        parts.push(...highlight(text.slice(from), lang));
        return (
          <div className={s.line} key={i}>
            <span className={s.ln}>{i + 1 + start}</span>
            <span className={s.code}>{parts}</span>
          </div>
        );
      })}
    </div>
  );
}

export function Avatar({ who, name }: { who: Who; name: string }) {
  return (
    <span className={s.avatar} data-who={who} title={name}>
      {name[0]}
    </span>
  );
}

export function RoomBar({
  roomId,
  people,
  lang,
  run,
  pressed,
}: {
  roomId: string;
  people: { who: Who; name: string }[];
  lang: string;
  run?: ReactNode;
  pressed?: boolean;
}) {
  return (
    <div className={s.bar}>
      <span className={s.roomName}>
        <span className={s.liveDot} />
        {roomId}
      </span>
      <span className={s.pill}>Copy link</span>
      <span className={s.people}>
        {people.map((p) => (
          <Avatar key={p.who} {...p} />
        ))}
      </span>
      <span className={s.spacer} />
      <span className={s.select}>{lang}</span>
      {run ?? (
        <span className={s.run} data-pressed={pressed ? "" : undefined}>
          ▶ Run
        </span>
      )}
    </div>
  );
}

export function OutputPane({ out, children }: { out: Output; children?: ReactNode }) {
  return (
    <div className={s.output}>
      <div className={s.outHead}>
        <span>Output</span>
        {out.state === "done" && (
          <span className={s.outMeta}>
            run by {out.by} · <span className={out.code === 0 ? s.ok : s.bad}>exit {out.code}</span>
            {out.ms !== undefined && <> · {Math.round(out.ms)} ms</>}
          </span>
        )}
        {children}
      </div>
      <pre className={s.outBody} aria-live="polite">
        {out.state === "idle" && <span className={s.placeholder}>Run your code to see output here.</span>}
        {out.state === "running" && <span className={s.placeholder}>Running…</span>}
        {out.state === "done" &&
          (out.lines.length === 0 ? (
            <span className={s.placeholder}>(no output)</span>
          ) : (
            out.lines.map((l, i) => (
              <span key={i} className={l.k === "err" ? s.stderr : undefined}>
                {l.t}
                {"\n"}
              </span>
            ))
          ))}
      </pre>
    </div>
  );
}

export function ChatPane({ msgs, footer, people }: { msgs: Msg[]; footer?: ReactNode; people?: number }) {
  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs.length]);
  return (
    <div className={s.chat}>
      <div className={s.chatHead}>
        <span>Chat</span>
        {people !== undefined && <span className={s.chatCount}>{people} here</span>}
      </div>
      <div className={s.msgs} ref={listRef}>
        {msgs.map((m) => (
          <div key={m.id} className={s.msg} data-who={m.who}>
            <span className={s.msgName}>{m.name}</span>
            <span className={s.msgText}>{m.text}</span>
          </div>
        ))}
      </div>
      {footer ?? <div className={s.fakeInput}>Message</div>}
    </div>
  );
}

export function VideoTiles() {
  return (
    <div className={s.tiles}>
      {(
        [
          ["tolu", "Tolu"],
          ["sam", "Sam (you)"],
        ] as const
      ).map(([who, name]) => (
        <div key={who} className={s.tile} data-who={who}>
          <span className={s.tileFace}>{name[0]}</span>
          <span className={s.tileName}>{name}</span>
        </div>
      ))}
    </div>
  );
}

export function RoomFrame({ bar, editor, output, chat, className = "" }: { bar: ReactNode; editor: ReactNode; output: ReactNode; chat: ReactNode; className?: string }) {
  return (
    <div className={`${s.room} ${className}`}>
      {bar}
      <div className={s.body}>
        <div className={s.main}>
          <div className={s.editorWrap}>{editor}</div>
          {output}
        </div>
        {chat}
      </div>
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
export const SCENE_END = MSG4_AT + 100;

const MSGS: (Msg & { at: number })[] = [
  { id: 1, at: 0, who: "tolu", name: "Tolu", text: "Can we get this under O(n²)?" },
  { id: 2, at: 350, who: "sam", name: "Sam", text: "One pass with a dict. Watch." },
  { id: 3, at: MSG3_AT, who: "tolu", name: "Tolu", text: "[0, 1], and it only walks the list once." },
  { id: 4, at: MSG4_AT, who: "sam", name: "Sam", text: "Ship it." },
];

export const PEOPLE = [
  { who: "tolu" as const, name: "Tolu" },
  { who: "sam" as const, name: "Sam" },
];

export function scene(t: number) {
  const n = t < TYPE_START ? 0 : Math.min(FRAMES.length, Math.floor((t - TYPE_START) / CHAR_MS));
  const typed = TYPED.slice(0, n === 0 ? INDENT : FRAMES[n - 1]).split("\n");
  const lines = [...BEFORE, ...typed, ...AFTER];
  const samLine = BEFORE.length + typed.length - 1;
  const printLine = lines.length - 1;
  const carets: Caret[] = [
    { who: "sam", name: "Sam", line: samLine, col: typed[typed.length - 1].length },
    t < TOLU_MOVES
      ? { who: "tolu", name: "Tolu", line: 1, col: BEFORE[1].length }
      : { who: "tolu", name: "Tolu", line: printLine, col: 5 },
  ];
  const out: Output =
    t < RUN_AT
      ? { state: "idle", lines: [] }
      : t < OUT_AT
        ? { state: "running", lines: [] }
        : { state: "done", lines: [{ k: "out", t: "[0, 1]" }], by: "Tolu", code: 0, ms: 38 };
  return {
    lines,
    carets,
    out,
    msgs: MSGS.filter((m) => t >= m.at),
    pressed: t >= RUN_AT && t < RUN_AT + 180,
    done: t >= SCENE_END,
  };
}

/** Elapsed ms since mount, stopping at `end`. Reduced motion jumps straight to the end. */
export function usePlayback(end: number) {
  const reduce = usePrefersReducedMotion();
  const [t, setT] = useState(0);
  useEffect(() => {
    if (reduce) return;
    const t0 = performance.now();
    let raf = 0;
    const tick = () => {
      const e = performance.now() - t0;
      setT(Math.min(e, end));
      if (e < end) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [end, reduce]);
  return reduce ? end : t;
}

export function ThemeIcon({ theme }: { theme: "dark" | "light" }) {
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
