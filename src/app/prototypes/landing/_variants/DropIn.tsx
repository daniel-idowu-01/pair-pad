"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  CaretMark,
  ChatPane,
  FREE_FEATURES,
  OutputPane,
  PRO_FEATURES,
  RoomBar,
  RoomFrame,
  ThemeIcon,
  fontVars,
  highlight,
  proLabel,
  useLanding,
  type Msg,
  type Output,
} from "./shared";
import sh from "./shared.module.css";
import s from "./di.module.css";

const START_CODE = `// This room is a demo. Edit anything, then press Run.
function twoSum(nums, target) {
  const seen = new Map();
  for (let i = 0; i < nums.length; i++) {
    const need = target - nums[i];
    if (seen.has(need)) return [seen.get(need), i];
    seen.set(nums[i], i);
  }
}

console.log(twoSum([2, 7, 11, 15], 9));
`;

// Runs the visitor's own code in a throwaway worker: no DOM, no page access, killed after 3 s.
const WORKER_SRC = `
self.onmessage = function (e) {
  var out = [];
  function fmt(v) {
    if (typeof v === "string") return v;
    try { return JSON.stringify(v); } catch (_) { return String(v); }
  }
  function push(k) { return function () { out.push({ k: k, t: Array.prototype.map.call(arguments, fmt).join(" ") }); }; }
  self.console = { log: push("out"), info: push("out"), warn: push("err"), error: push("err") };
  var t0 = performance.now();
  try {
    (0, eval)(e.data);
    self.postMessage({ out: out, ms: performance.now() - t0, code: 0 });
  } catch (x) {
    out.push({ k: "err", t: x && x.name ? x.name + ": " + x.message : String(x) });
    self.postMessage({ out: out, ms: performance.now() - t0, code: 1 });
  }
};`;

function runInWorker(code: string): Promise<Omit<Output, "state" | "by">> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([WORKER_SRC], { type: "text/javascript" }));
    const worker = new Worker(url);
    const done = (r: Omit<Output, "state" | "by">) => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve(r);
    };
    const timer = setTimeout(
      () => done({ lines: [{ k: "err", t: "Stopped after 3 s. Is there an infinite loop?" }], code: 124, ms: 3000 }),
      3000
    );
    worker.onmessage = (e: MessageEvent<{ out: Output["lines"]; ms: number; code: number }>) =>
      done({ lines: e.data.out, ms: e.data.ms, code: e.data.code });
    worker.onerror = (e) => {
      e.preventDefault();
      done({ lines: [{ k: "err", t: e.message }], code: 1 });
    };
    worker.postMessage(code);
  });
}

const PEOPLE = [
  { who: "you" as const, name: "You" },
  { who: "ada" as const, name: "Ada" },
];

function DemoRoom() {
  const [code, setCode] = useState(START_CODE);
  const [out, setOut] = useState<Output>({ state: "idle", lines: [] });
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [draft, setDraft] = useState("");
  const [pressed, setPressed] = useState(false);
  const said = useRef({ run: 0, chat: false });
  const nextId = useRef(1);
  const isMac = useSyncExternalStore(
    () => () => {},
    () => /Mac|iPhone|iPad/.test(navigator.platform),
    () => false
  );

  const add = (who: Msg["who"], name: string, text: string) =>
    setMsgs((m) => [...m, { id: nextId.current++, who, name, text }]);

  useEffect(() => {
    const t = setTimeout(() => add("ada", "Ada", "Hi, I'm the demo partner. Try changing the 9 to 26, then Run."), 1200);
    return () => clearTimeout(t);
  }, []);

  async function run() {
    if (out.state === "running") return;
    setPressed(true);
    setTimeout(() => setPressed(false), 160);
    setOut({ state: "running", lines: [] });
    const r = await runInWorker(code);
    setOut({ state: "done", by: "You", ...r });
    said.current.run += 1;
    if (said.current.run === 1) {
      const first = r.lines.find((x) => x.k === "out")?.t;
      setTimeout(
        () =>
          add(
            "ada",
            "Ada",
            r.code === 0 && first
              ? `Got ${first} on my side too. In a real room, everyone sees each run.`
              : "That one failed for me too. Every run shows up for the whole room, errors included."
          ),
        600
      );
    }
  }

  function send(e: React.FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    add("you", "You", text);
    setDraft("");
    if (!said.current.chat) {
      said.current.chat = true;
      setTimeout(
        () => add("ada", "Ada", "I'm a script, so that's as far as I go. Start a real room and send the link to someone who can answer."),
        700
      );
    }
  }

  const lines = code.split("\n");
  // Ada's cursor rests at the end of the console.log line, wherever that ends up.
  let adaLine = lines.findIndex((x) => x.includes("console.log"));
  if (adaLine < 0) adaLine = Math.max(0, lines.length - 1);

  return (
    <RoomFrame
      className={s.room}
      bar={
        <RoomBar
          roomId="demo-room"
          people={PEOPLE}
          lang="JavaScript"
          run={
            <button type="button" className={sh.run} data-pressed={pressed ? "" : undefined} onClick={run} disabled={out.state === "running"}>
              ▶ Run <kbd className={s.kbd}>{isMac ? "⌘↵" : "Ctrl ↵"}</kbd>
            </button>
          }
        />
      }
      editor={
        <div className={s.scroller}>
          <div className={s.gutter} aria-hidden>
            {lines.map((_, i) => (
              <div key={i}>{i + 1}</div>
            ))}
          </div>
          <div className={s.stack}>
            <pre className={s.pre} aria-hidden>
              {lines.map((ln, i) => (
                <span key={i}>
                  {highlight(ln, "javascript")}
                  {i === adaLine && <CaretMark who="ada" name="Ada" />}
                  {"\n"}
                </span>
              ))}
            </pre>
            <textarea
              className={s.ta}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  run();
                }
              }}
              spellCheck={false}
              wrap="off"
              autoCapitalize="off"
              autoComplete="off"
              aria-label="Demo code editor (JavaScript)"
            />
          </div>
        </div>
      }
      output={
        <OutputPane out={out}>
          {code !== START_CODE && (
            <button type="button" className={s.reset} onClick={() => setCode(START_CODE)}>
              Reset code
            </button>
          )}
        </OutputPane>
      }
      chat={
        <ChatPane
          msgs={msgs}
          people={2}
          footer={
            <form className={s.chatForm} onSubmit={send}>
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Message"
                aria-label="Chat message"
                maxLength={280}
              />
              <button type="submit" disabled={!draft.trim()}>
                Send
              </button>
            </form>
          }
        />
      }
    />
  );
}

export default function DropIn() {
  const l = useLanding();

  return (
    <div className={`${fontVars} ${s.page}`} data-theme={l.theme}>
      <div className={s.stage}>
        <header className={s.top}>
          <div className={s.pitch}>
            <Link className={s.brand} href="/">
              <span className={s.brandDot} />
              pair pad
            </Link>
            <h1 className={s.h1}>A shared code editor that runs your code. This room is a demo: edit it, run it.</h1>
          </div>
          <div className={s.actions}>
            <form className={s.join} onSubmit={l.join}>
              <input
                value={l.joinId}
                onChange={(e) => l.setJoinId(e.target.value)}
                placeholder="Room code"
                aria-label="Room code"
                autoComplete="off"
                spellCheck={false}
              />
              <button type="submit" disabled={!l.joinId.trim()}>
                Join
              </button>
            </form>
            <button type="button" className={s.primary} onClick={l.newRoom}>
              Start a real room
            </button>
            <button type="button" className={s.iconBtn} onClick={l.toggleTheme} aria-label={`Switch to ${l.theme === "dark" ? "light" : "dark"} mode`}>
              <ThemeIcon theme={l.theme} />
            </button>
            {l.signedIn ? (
              <a className={s.textBtn} href="/rooms">
                My rooms
              </a>
            ) : (
              !l.sessionLoading && (
                <button type="button" className={s.textBtn} onClick={l.signIn}>
                  Sign in
                </button>
              )
            )}
          </div>
        </header>
        <div className={s.roomArea}>
          <DemoRoom />
        </div>
      </div>

      <main className={s.below}>
        <section className={s.adds}>
          <h2 className={s.h2}>A real room adds everyone else.</h2>
          <div className={s.addGrid}>
            <div>
              <h3>Their cursors, live</h3>
              <p>Send the link and each person gets a named cursor in the same file. No account, no install.</p>
            </div>
            <div>
              <h3>Python too</h3>
              <p>JavaScript and Python run free in isolated sandboxes. Nine more languages run on Pro.</p>
            </div>
            <div>
              <h3>Chat and video</h3>
              <p>Talk next to the code instead of in another tab. Up to 5 people per room on Free.</p>
            </div>
          </div>
        </section>

        <section className={s.pricing} id="di-pricing">
          <div className={s.plan}>
            <div className={s.planHead}>
              <span>Free</span>
              <strong>₦0</strong>
            </div>
            <ul>
              {FREE_FEATURES.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
            <button type="button" className={s.primary} onClick={l.newRoom}>
              Start a real room
            </button>
          </div>
          <div className={s.plan}>
            <div className={s.planHead}>
              <span>Pro</span>
              <strong>
                ₦15,000<small>/month</small>
              </strong>
            </div>
            <ul>
              {PRO_FEATURES.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
            <button type="button" className={s.secondary} onClick={l.upgrade} disabled={l.isPro || l.checkingOut}>
              {proLabel(l)}
            </button>
          </div>
        </section>
      </main>

      <footer className={s.footer}>
        <span>pair pad</span>
        <span>© {new Date().getFullYear()} pair pad</span>
      </footer>
    </div>
  );
}
