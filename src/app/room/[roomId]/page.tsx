"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { signIn, signOut, useSession } from "next-auth/react";
import Editor, { OnMount, loader as monacoLoader } from "@monaco-editor/react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import type { editor as MonacoEditorNS } from "monaco-editor";
import { colorForSeed, identityFromSeed, type UserIdentity } from "@/lib/identity";
import { DISPLAY_LANGUAGES, defaultCodeFor, isExecutable, type DisplayLanguage } from "@/lib/languages";
import SidePanel, { type ChatMessage } from "./SidePanel";
import { recordRoomVisit } from "@/app/rooms/actions";
import styles from "./room.module.css";

type Language = DisplayLanguage;

const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:1234";
const DEFAULT_LANGUAGE: Language = "javascript";

type ExecuteResponse = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
};

// Shared across every client in the room via a Y.Map on the same document
// used for the code - running, the result, and who ran it all broadcast for
// free through the sync infrastructure already in place, no separate
// message type or server relay needed.
type ExecutionState = {
  status: "idle" | "running" | "done" | "error";
  language: Language;
  result: ExecuteResponse | null;
  error: string | null;
  requestedBy: string | null;
};

const IDLE_EXECUTION_STATE: ExecutionState = {
  status: "idle",
  language: DEFAULT_LANGUAGE,
  result: null,
  error: null,
  requestedBy: null,
};

function readExecutionState(map: Y.Map<unknown>): ExecutionState {
  return {
    status: (map.get("status") as ExecutionState["status"]) ?? "idle",
    language: (map.get("language") as Language) ?? DEFAULT_LANGUAGE,
    result: (map.get("result") as ExecuteResponse) ?? null,
    error: (map.get("error") as string) ?? null,
    requestedBy: (map.get("requestedBy") as string) ?? null,
  };
}

type ConnectionStatus = "connecting" | "connected" | "disconnected";

// GitHub sign-in (next-auth) is still wired up below but not offered in the
// UI right now - postponed until there's an actual use for a real account
// (room ownership, history, etc.). Until then this is the primary identity
// mechanism: pick a name once, remember it on this device.
const NAME_STORAGE_KEY = "pairpad:display-name";

export default function RoomPage() {
  const params = useParams<{ roomId: string }>();
  const roomId = params.roomId;

  const [editorInstance, setEditorInstance] = useState<MonacoEditorNS.IStandaloneCodeEditor | null>(
    null
  );
  // @monaco-editor/react defaults to fetching Monaco from a CDN
  // (cdn.jsdelivr.net) at whatever version its own loader is pinned to -
  // independent of, and often different from, the monaco-editor version
  // actually installed in node_modules (confirmed: CDN served 0.55.1 while
  // node_modules/monaco-editor is 0.56.0). y-monaco's MonacoBinding needs to
  // operate on the exact same monaco-editor module instance the rendered
  // <Editor> uses - a version mismatch between the two is a plausible source
  // of the "Canceled" unhandled rejections seen in dev. Pointing the loader
  // at the local package (below) makes both sides use the one on disk, and
  // also means the editor no longer depends on a CDN being reachable.
  const [monacoReady, setMonacoReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    // The CDN loader also sets up Monaco's background workers transparently;
    // local-instance mode doesn't, so they have to be configured explicitly.
    // Monaco bundles rich language services (and their own dedicated
    // workers) for JSON/CSS/HTML/TypeScript by default regardless of
    // whether this app uses their IntelliSense features - the generic
    // editor worker alone isn't enough once the "javascript"/"typescript"
    // language mode is active, since it expects TS-specific worker methods
    // (diagnostics, inlay hints, ...) the generic worker doesn't implement.
    // Every other language here (python, go, rust, ...) has no bundled
    // Monaco language service and falls through to the generic worker.
    // Each case needs its own literal `new URL("...", import.meta.url)` -
    // Turbopack's worker-bundling only recognizes static string literals at
    // that exact call site, not a computed/variable path.
    (window as unknown as { MonacoEnvironment: { getWorker: (workerId: string, label: string) => Worker } }).MonacoEnvironment = {
      getWorker: (_workerId, label) => {
        switch (label) {
          case "json":
            return new Worker(new URL("monaco-editor/language/json/json.worker.js", import.meta.url), {
              type: "module",
            });
          case "css":
          case "scss":
          case "less":
            return new Worker(new URL("monaco-editor/language/css/css.worker.js", import.meta.url), {
              type: "module",
            });
          case "html":
          case "handlebars":
          case "razor":
            return new Worker(new URL("monaco-editor/language/html/html.worker.js", import.meta.url), {
              type: "module",
            });
          case "typescript":
          case "javascript":
            return new Worker(
              new URL("monaco-editor/language/typescript/ts.worker.js", import.meta.url),
              { type: "module" }
            );
          default:
            return new Worker(new URL("monaco-editor/editor/editor.worker.js", import.meta.url), {
              type: "module",
            });
        }
      },
    };
    import("monaco-editor").then((monaco) => {
      if (cancelled) return;
      monacoLoader.config({ monaco });
      setMonacoReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const { data: session, status: sessionStatus } = useSession();
  // Spectator (view-only) links are a Pro feature: generating one requires
  // being signed in, same "signed in" proxy Stage 3 uses elsewhere for
  // Pro-ish features (there's no billing yet). *Opening* a link that
  // already carries ?view=1 doesn't require signing in, though - the
  // restriction belongs to the link the host generated, not to whoever
  // receives it, so a candidate/spectator doesn't need an account.
  const signedIn = sessionStatus === "authenticated" && !!session?.user;
  const searchParams = useSearchParams();
  // ?name=... lets a demo/screen-recording force a specific display name
  // (see docs/demo-recording/) instead of prompting - deterministic from the
  // URL itself, so unlike localStorage below it's safe to read synchronously
  // without a hydration-mismatch risk.
  const nameOverride = searchParams.get("name");
  // ?view=1 gives out a spectator link: same room, but the editor is
  // read-only and Run/language controls are disabled, so an interview host
  // can hand out a link that can watch but not edit. Deterministic from the
  // URL like nameOverride above, so also safe to read synchronously.
  const isViewOnly = searchParams.get("view") === "1";

  // undefined = haven't checked localStorage yet (avoids flashing the name
  // prompt for a frame before we've had a chance to look); null = checked,
  // nothing stored - prompt for one; string = a name is stored, use it.
  const [storedName, setStoredName] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (nameOverride) return;
    // localStorage doesn't exist during SSR at all (unlike Math.random(),
    // which just gives a different value, reading it there throws) - has to
    // be deferred to an effect, same as the earlier random-identity fix this
    // replaces (see git history) had to be.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStoredName(localStorage.getItem(NAME_STORAGE_KEY));
  }, [nameOverride]);

  const [manualRename, setManualRename] = useState(false);
  const showNamePrompt = !nameOverride && !session?.user && (storedName === null || manualRename);

  function saveName(rawName: string) {
    const trimmed = rawName.trim().slice(0, 40);
    if (!trimmed) return;
    localStorage.setItem(NAME_STORAGE_KEY, trimmed);
    setStoredName(trimmed);
    setManualRename(false);
  }

  function pickRandomName() {
    const randomName = identityFromSeed(crypto.randomUUID()).name;
    localStorage.setItem(NAME_STORAGE_KEY, randomName);
    setStoredName(randomName);
    setManualRename(false);
  }

  const anonymousIdentity: UserIdentity | null = useMemo(() => {
    if (nameOverride) return { name: nameOverride, color: colorForSeed(nameOverride) };
    if (storedName) return { name: storedName, color: colorForSeed(storedName) };
    return null;
  }, [nameOverride, storedName]);
  const identity: UserIdentity | null = useMemo(() => {
    if (session?.user) {
      const seed = session.user.email ?? session.user.name ?? "github-user";
      return { name: session.user.name ?? "GitHub user", color: colorForSeed(seed) };
    }
    return anonymousIdentity;
  }, [session, anonymousIdentity]);

  // Records this room into the signed-in user's "My rooms" history (see
  // src/app/rooms/) - a plain upsert server action, so re-firing on an
  // unrelated re-render is harmless, but keying on the user's id rather than
  // the whole session object avoids re-calling it every time useSession()'s
  // background token refresh hands back a new (but equivalent) object.
  const userId = session?.user?.id;
  useEffect(() => {
    if (userId && roomId) recordRoomVisit(roomId).catch(() => {});
  }, [userId, roomId]);

  const [remoteUsers, setRemoteUsers] = useState<Record<number, UserIdentity>>({});
  const [copied, setCopied] = useState(false);
  const [copiedViewLink, setCopiedViewLink] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("connecting");
  // Set when the collab server rejects the join outright (free-tier
  // participant cap - see server/collab-server.mjs) rather than just being
  // disconnected/reconnecting. y-websocket recognizes close codes in the
  // 4400-4499 range as terminal and stops retrying on its own; this just
  // captures the reason so the UI can explain why instead of showing an
  // endless "connecting" spinner.
  const [roomFullReason, setRoomFullReason] = useState<string | null>(null);
  const [execution, setExecution] = useState<ExecutionState>(IDLE_EXECUTION_STATE);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [lastSeenChatCount, setLastSeenChatCount] = useState(0);

  const ydocRef = useRef<Y.Doc | null>(null);
  const yExecutionRef = useRef<Y.Map<unknown> | null>(null);
  const yChatRef = useRef<Y.Array<ChatMessage> | null>(null);
  const providerRef = useRef<WebsocketProvider | null>(null);
  const identityRef = useRef<UserIdentity | null>(null);

  const unreadChatCount = panelOpen ? 0 : Math.max(0, chatMessages.length - lastSeenChatCount);

  // Marks every message visible right now as "seen" - called on both open
  // and close, since either transition means the user just looked at (or
  // stopped looking at) the current message list.
  function toggleChatPanel() {
    setLastSeenChatCount(chatMessages.length);
    setPanelOpen((o) => !o);
  }

  function closeChatPanel() {
    setLastSeenChatCount(chatMessages.length);
    setPanelOpen(false);
  }

  const handleEditorMount: OnMount = (editor) => {
    setEditorInstance(editor);
  };

  // Pushes every identity change (initial resolution, or a manual rename)
  // straight into awareness, without needing to tear down and recreate the
  // whole connection just because the display name or color changed - kept
  // as a ref for the connection effect below to read at connect time, since
  // that effect intentionally does NOT depend on identity (see there).
  useEffect(() => {
    identityRef.current = identity;
    if (identity) {
      providerRef.current?.awareness.setLocalStateField("user", identity);
    }
  }, [identity]);

  useEffect(() => {
    if (!editorInstance || !roomId) return;

    let cancelled = false;
    // Clears a stale message from a previous roomId if this effect re-runs
    // without a full remount (e.g. client-side navigation between rooms) -
    // same precedent as the localStorage read below for a one-off reset
    // that isn't "subscribe to an external system.".
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRoomFullReason(null);
    const ydoc = new Y.Doc();
    const provider = new WebsocketProvider(WS_URL, roomId, ydoc);
    const ytext = ydoc.getText("monaco");
    const yExecution = ydoc.getMap("execution");
    const yChat = ydoc.getArray<ChatMessage>("chat");
    ydocRef.current = ydoc;
    yExecutionRef.current = yExecution;
    yChatRef.current = yChat;
    providerRef.current = provider;
    let binding: InstanceType<typeof import("y-monaco").MonacoBinding> | undefined;

    if (identityRef.current) {
      provider.awareness.setLocalStateField("user", identityRef.current);
    }
    provider.on("status", ({ status }: { status: ConnectionStatus }) => setConnectionStatus(status));
    provider.on("closed", ({ reason }: { code: number; reason: string }) => setRoomFullReason(reason));

    const updateRemoteUsers = () => {
      const next: Record<number, UserIdentity> = {};
      provider.awareness.getStates().forEach((state, clientId) => {
        if (clientId === ydoc.clientID) return;
        const user = (state as { user?: UserIdentity }).user;
        if (user?.name && user?.color) next[clientId] = user;
      });
      setRemoteUsers(next);
    };
    provider.awareness.on("change", updateRemoteUsers);
    updateRemoteUsers();

    const updateExecutionState = () => setExecution(readExecutionState(yExecution));
    yExecution.observe(updateExecutionState);
    updateExecutionState();

    const updateChatMessages = () => setChatMessages(yChat.toArray());
    yChat.observe(updateChatMessages);
    updateChatMessages();

    // Bind only once BOTH the (async) y-monaco module has loaded and the
    // initial sync with the server has completed, then seed default content
    // in the same synchronous tick as binding creation. Doing these
    // independently (as separate .then()/once() callbacks) left a window
    // where a fast typist could insert text into ytext before the seed
    // check ran, or vice versa, producing an interleaved CRDT mess in a
    // brand-new room.
    //
    // y-monaco statically imports the `monaco-editor` package, which touches
    // `window` at module scope - it can only be loaded in the browser, never
    // during Next.js's server render of this "use client" component.
    const syncPromise = new Promise<void>((resolve) => provider.once("sync", () => resolve()));

    Promise.all([import("y-monaco"), syncPromise]).then(([{ MonacoBinding }]) => {
      if (cancelled) return;
      const model = editorInstance.getModel();
      if (model) {
        binding = new MonacoBinding(ytext, model, new Set([editorInstance]), provider.awareness);
        if (ytext.length === 0) {
          ydoc.transact(() => {
            ytext.insert(0, defaultCodeFor(DEFAULT_LANGUAGE));
            yExecution.set("language", DEFAULT_LANGUAGE);
            yExecution.set("status", "idle");
          });
        }
      }
    });

    return () => {
      cancelled = true;
      provider.awareness.off("change", updateRemoteUsers);
      yExecution.unobserve(updateExecutionState);
      yChat.unobserve(updateChatMessages);
      binding?.destroy();
      provider.destroy();
      ydoc.destroy();
      ydocRef.current = null;
      yExecutionRef.current = null;
      yChatRef.current = null;
      providerRef.current = null;
    };
  }, [editorInstance, roomId]);

  function handleLanguageChange(next: Language) {
    const ydoc = ydocRef.current;
    const yExecution = yExecutionRef.current;
    if (!ydoc || !yExecution || isViewOnly) return;

    // Swaps in the new language's "hello world" only if the editor still
    // holds the previous language's untouched default (or is empty) -
    // never overwrites code someone in the room has actually written.
    // Line endings are normalized before comparing: Monaco's own model can
    // feed \r\n back into ytext, which would otherwise make an untouched
    // default silently fail to match itself.
    const normalize = (s: string) => s.replace(/\r\n/g, "\n");
    const ytext = ydoc.getText("monaco");
    const previousLanguage = readExecutionState(yExecution).language;
    const currentText = normalize(ytext.toString());
    const isUntouched = currentText.length === 0 || currentText === normalize(defaultCodeFor(previousLanguage));

    ydoc.transact(() => yExecution.set("language", next));

    if (isUntouched) {
      // Goes through Monaco's own model API, not a direct ytext.delete()+
      // insert() - that path hit a real y-monaco edge case where replacing
      // a longer snippet with a shorter one left trailing lines from the
      // old content stuck in the visible editor (confirmed: ytext itself
      // was correct, but editorInstance.getValue() wasn't). setValue()
      // goes through the same Monaco -> Yjs sync path a normal keystroke
      // already uses correctly, sidestepping the bug entirely.
      editorInstance?.getModel()?.setValue(defaultCodeFor(next));
    }
  }

  async function handleRun() {
    const ydoc = ydocRef.current;
    const yExecution = yExecutionRef.current;
    if (!ydoc || !yExecution || !identity || isViewOnly || !isExecutable(execution.language)) return;

    ydoc.transact(() => {
      yExecution.set("status", "running");
      yExecution.set("requestedBy", identity.name);
      yExecution.set("result", null);
      yExecution.set("error", null);
    });

    try {
      const code = editorInstance?.getValue() ?? "";
      const language = readExecutionState(yExecution).language;
      const res = await fetch("/api/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, language }),
      });
      const data = await res.json();
      ydoc.transact(() => {
        if (!res.ok) {
          yExecution.set("status", "error");
          yExecution.set("error", data.error ?? `Request failed with status ${res.status}`);
        } else {
          yExecution.set("status", "done");
          yExecution.set("result", data);
        }
      });
    } catch {
      ydoc.transact(() => {
        yExecution.set("status", "error");
        yExecution.set("error", "Could not reach the execution service.");
      });
    }
  }

  function handleSendChatMessage(text: string) {
    const ydoc = ydocRef.current;
    const yChat = yChatRef.current;
    if (!ydoc || !yChat || !identity) return;
    const trimmed = text.trim().slice(0, 500);
    if (!trimmed) return;
    const message: ChatMessage = {
      id: crypto.randomUUID(),
      author: identity.name,
      color: identity.color,
      text: trimmed,
      ts: Date.now(),
    };
    ydoc.transact(() => yChat.push([message]));
  }

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API unavailable (e.g. insecure context) - nothing to fall
      // back to that's worth the complexity for a portfolio project.
    }
  }

  async function handleCopyViewLink() {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("view", "1");
      await navigator.clipboard.writeText(url.toString());
      setCopiedViewLink(true);
      setTimeout(() => setCopiedViewLink(false), 1500);
    } catch {
      // Same as handleCopyLink above - no fallback worth the complexity here.
    }
  }

  const running = execution.status === "running";
  const activeUsers = identity ? [identity, ...Object.values(remoteUsers)] : Object.values(remoteUsers);

  return (
    <div className={styles.container}>
      {roomFullReason && (
        <div className={styles.modalOverlay}>
          <div className={styles.modalCard}>
            <h2 className={styles.modalTitle}>Room is full</h2>
            <p className={styles.modalSubtitle}>{roomFullReason}</p>
            <div className={styles.modalActions}>
              <button type="button" className={styles.modalPrimaryButton} onClick={() => signIn("github")}>
                Sign in with GitHub
              </button>
            </div>
          </div>
        </div>
      )}
      {showNamePrompt && !roomFullReason && (
        <div className={styles.modalOverlay}>
          <form
            className={styles.modalCard}
            onSubmit={(e) => {
              e.preventDefault();
              const value = new FormData(e.currentTarget).get("name");
              if (typeof value === "string") saveName(value);
            }}
          >
            <h2 className={styles.modalTitle}>
              {manualRename ? "Change your name" : "What should we call you?"}
            </h2>
            {!manualRename && (
              <p className={styles.modalSubtitle}>
                Shown to others in this room. Saved on this device so you won&apos;t be asked again.
              </p>
            )}
            <input
              name="name"
              className={styles.modalInput}
              defaultValue={storedName ?? ""}
              autoFocus
              required
              maxLength={40}
              placeholder="e.g. Ada Lovelace"
            />
            <div className={styles.modalActions}>
              {manualRename ? (
                <button
                  type="button"
                  className={styles.modalSecondaryButton}
                  onClick={() => setManualRename(false)}
                >
                  Cancel
                </button>
              ) : (
                <button type="button" className={styles.modalSecondaryButton} onClick={pickRandomName}>
                  Use a random name
                </button>
              )}
              <button type="submit" className={styles.modalPrimaryButton}>
                {manualRename ? "Save" : "Continue"}
              </button>
            </div>
          </form>
        </div>
      )}
      {Object.keys(remoteUsers).length > 0 && (
        <style>
          {Object.entries(remoteUsers)
            .map(
              ([clientId, user]) => `
                .yRemoteSelectionHead-${clientId} { border-color: ${user.color}; }
                .yRemoteSelectionHead-${clientId}::after { content: "${user.name}"; background-color: ${user.color}; }
                .yRemoteSelection-${clientId} { background-color: ${user.color}33; }
              `
            )
            .join("\n")}
        </style>
      )}
      <header className={styles.header}>
        <div className={styles.headerLeft}>
          <span className={styles.title}>Pair Pad - Code</span>
          {isViewOnly && <span className={styles.viewBadge}>Viewing (read-only)</span>}
          <button className={styles.copyButton} onClick={handleCopyLink}>
            {copied ? "Copied!" : `Room: ${roomId}`}
          </button>
          {!isViewOnly && signedIn && (
            <button className={styles.copyButton} onClick={handleCopyViewLink}>
              {copiedViewLink ? "Copied!" : "Copy view-only link"}
            </button>
          )}
          {!isViewOnly && !signedIn && sessionStatus !== "loading" && (
            <button
              className={styles.copyButton}
              onClick={() => signIn("github")}
              title="View-only spectator links are a Pro feature - sign in with GitHub to create one"
            >
              Copy view-only link 🔒
            </button>
          )}
          <span
            className={styles.connectionDot}
            data-status={connectionStatus}
            title={
              connectionStatus === "connected"
                ? "Connected"
                : connectionStatus === "connecting"
                  ? "Connecting…"
                  : "Disconnected - reconnecting…"
            }
          />
          <div className={styles.userList}>
            {activeUsers.map((user, i) => {
              const isSelf = i === 0 && !session?.user;
              return (
                <span
                  key={i}
                  className={styles.userChip}
                  style={{ backgroundColor: user.color, cursor: isSelf ? "pointer" : undefined }}
                  title={isSelf ? `${user.name} (click to change your name)` : user.name}
                  onClick={isSelf ? () => setManualRename(true) : undefined}
                >
                  {user.name
                    .split(" ")
                    .map((w) => w[0])
                    .join("")}
                </span>
              );
            })}
          </div>
        </div>
        <div className={styles.controls}>
          <select
            className={styles.select}
            value={execution.language}
            disabled={isViewOnly}
            onChange={(e) => handleLanguageChange(e.target.value as Language)}
          >
            {DISPLAY_LANGUAGES.map((lang) => (
              <option key={lang.id} value={lang.id}>
                {lang.label}
              </option>
            ))}
          </select>
          <button
            className={styles.runButton}
            onClick={handleRun}
            disabled={running || isViewOnly || !isExecutable(execution.language)}
            title={
              isViewOnly
                ? "Read-only link - can't run code"
                : !isExecutable(execution.language)
                  ? `Execution isn't supported for ${execution.language} yet`
                  : undefined
            }
          >
            {running ? "Running…" : "Run"}
          </button>
          <button className={styles.chatToggle} onClick={toggleChatPanel}>
            Chat
            {unreadChatCount > 0 && <span className={styles.unreadBadge}>{unreadChatCount}</span>}
          </button>
          {sessionStatus === "authenticated" && session?.user && (
            <a className={styles.myRoomsLink} href="/rooms">
              My rooms
            </a>
          )}
          {sessionStatus === "authenticated" && session?.user ? (
            <button
              className={styles.authButton}
              onClick={() => signOut()}
              title={`Signed in as ${session.user.name ?? session.user.email}. Click to sign out.`}
            >
              {session.user.image && (
                // eslint-disable-next-line @next/next/no-img-element
                <img className={styles.avatar} src={session.user.image} alt="" />
              )}
              {session.user.name ?? "Signed in"}
            </button>
          ) : (
            sessionStatus !== "loading" && (
              <button className={styles.authButton} onClick={() => signIn("github")}>
                Sign in with GitHub
              </button>
            )
          )}
        </div>
      </header>

      <div className={styles.body}>
        <div className={styles.editorWrap}>
          {monacoReady ? (
            <Editor
              height="100%"
              language={execution.language}
              theme="vs-dark"
              onMount={handleEditorMount}
              options={{
                minimap: { enabled: false },
                fontSize: 14,
                automaticLayout: true,
                readOnly: isViewOnly,
              }}
            />
          ) : (
            <div className={styles.editorLoading}>Loading editor…</div>
          )}
        </div>

        <div className={styles.outputWrap}>
          <div className={styles.outputHeader}>
            <span>Output</span>
            {execution.requestedBy && (running || execution.result || execution.error) && (
              <span className={styles.requestedBy}>run by {execution.requestedBy}</span>
            )}
            {execution.result && (
              <span className={styles.exitCode}>
                exit code: {execution.result.exitCode ?? "-"}
                {execution.result.timedOut && " (timed out)"}
              </span>
            )}
          </div>
          <pre className={styles.output}>
            {running && <span className={styles.placeholder}>Running…</span>}
            {!running && execution.error && <span className={styles.stderr}>{execution.error}</span>}
            {!running && !execution.error && execution.result && (
              <>
                {execution.result.stdout}
                {execution.result.stderr && (
                  <span className={styles.stderr}>
                    {execution.result.stdout ? "\n" : ""}
                    {execution.result.stderr}
                  </span>
                )}
                {!execution.result.stdout && !execution.result.stderr && (
                  <span className={styles.placeholder}>(no output)</span>
                )}
              </>
            )}
            {!running && !execution.error && !execution.result && (
              <span className={styles.placeholder}>Run your code to see output here.</span>
            )}
          </pre>
        </div>
      </div>

      <SidePanel
        open={panelOpen}
        onClose={closeChatPanel}
        roomId={roomId}
        identity={identity}
        messages={chatMessages}
        onSendMessage={handleSendChatMessage}
      />
    </div>
  );
}
