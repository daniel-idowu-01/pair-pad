"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { signIn, signOut, useSession } from "next-auth/react";
import Editor, { OnMount, loader as monacoLoader } from "@monaco-editor/react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import type { editor as MonacoEditorNS } from "monaco-editor";
import { colorForSeed, identityFromSeed, type UserIdentity } from "@/lib/identity";
import {
  DISPLAY_LANGUAGES,
  defaultCodeFor,
  isExecutable,
  isLivePreviewLanguage,
  isProLanguage,
  normalizeLanguage,
  type DisplayLanguage,
} from "@/lib/languages";
import { buildPreviewDoc } from "@/lib/htmlPreview";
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
  durationMs: number;
};

// "820ms" below 1s (where the extra precision is the useful part), "4.3s"
// above it (where nobody needs millisecond precision).
function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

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
    // A room saved before a language was removed can still hold its old id.
    language: normalizeLanguage(map.get("language")) ?? DEFAULT_LANGUAGE,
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
  // Points @monaco-editor/react at the local monaco-editor install instead
  // of its CDN default, so it can't drift out of version-sync with the
  // instance y-monaco's MonacoBinding uses.
  const [monacoReady, setMonacoReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    // Local-instance mode needs its workers configured explicitly (the CDN
    // loader does this for you). One literal new URL(...) per language -
    // Turbopack's worker-bundling only recognizes static string literals.
    (window as unknown as { MonacoEnvironment: { getWorker: (workerId: string, label: string) => Worker } }).MonacoEnvironment = {
      getWorker: (_workerId, label) => {
        switch (label) {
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
  // Spectator links are Pro: generating one needs an active subscription,
  // but opening one doesn't - the restriction belongs to the host's link,
  // not the viewer.
  const isPro = session?.user?.plan === "pro";
  const searchParams = useSearchParams();
  // For demo recordings (docs/demo-recording/): forces a display name
  // instead of prompting. Safe to read synchronously, unlike localStorage.
  const nameOverride = searchParams.get("name");
  // Spectator link: read-only editor, Run/language controls disabled.
  const isViewOnly = searchParams.get("view") === "1";

  // undefined = haven't checked localStorage yet; null = checked, nothing
  // stored; string = a name is stored.
  const [storedName, setStoredName] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (nameOverride) return;
    // localStorage doesn't exist during SSR, so this can't run at module scope.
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

  // Records this room into the signed-in user's "My rooms" history. Keyed
  // on the user id, not the session object, so it doesn't re-fire on every
  // background token refresh.
  const userId = session?.user?.id;
  useEffect(() => {
    if (userId && roomId) recordRoomVisit(roomId).catch(() => {});
  }, [userId, roomId]);

  const [remoteUsers, setRemoteUsers] = useState<Record<number, UserIdentity>>({});
  const [copied, setCopied] = useState(false);
  const [copiedViewLink, setCopiedViewLink] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("connecting");
  // Set when the collab server rejects the join outright (room at capacity)
  // rather than just disconnecting - see server/collab-server.mjs.
  const [roomFullReason, setRoomFullReason] = useState<string | null>(null);
  const [execution, setExecution] = useState<ExecutionState>(IDLE_EXECUTION_STATE);
  // HTML/CSS/JS's live preview - rendered entirely client-side (see the
  // isLivePreviewLanguage effect below), so unlike `execution` this never
  // touches yExecution/the server: nothing here is shared room state beyond
  // the editor text itself, which is already synced.
  const [htmlPreviewSrc, setHtmlPreviewSrc] = useState("");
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

  // Pushes identity changes into awareness without tearing down the
  // connection - kept as a ref since the connection effect below doesn't
  // depend on identity.
  useEffect(() => {
    identityRef.current = identity;
    if (identity) {
      providerRef.current?.awareness.setLocalStateField("user", identity);
    }
  }, [identity]);

  useEffect(() => {
    if (!editorInstance || !roomId) return;

    let cancelled = false;
    // Clears a stale message if this effect re-runs for a different roomId.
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

    // Bind only once y-monaco has loaded AND the initial sync has completed,
    // then seed in the same tick - doing these separately left a window
    // where a fast typist could interleave keystrokes with the seed insert,
    // corrupting the CRDT in a brand-new room. y-monaco is dynamically
    // imported since it touches `window` at module scope.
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

  // Debounced live preview for HTML/CSS/JS: re-renders from whatever's
  // currently in the (already Yjs-synced) editor, for local edits and
  // remote ones alike - y-monaco applies remote changes through the same
  // Monaco model, so onDidChangeModelContent fires for both. No new synced
  // state, no server round-trip; every client renders its own copy from the
  // same text everyone's already looking at.
  useEffect(() => {
    if (!editorInstance || !isLivePreviewLanguage(execution.language)) return;
    // Seeds the preview immediately on entering html mode (or on mount,
    // already there) - imperatively reading Monaco's current value, not
    // state React already has, so there's nothing to "derive during render"
    // instead of this.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHtmlPreviewSrc(editorInstance.getValue());
    let debounceTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleUpdate = () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => setHtmlPreviewSrc(editorInstance.getValue()), 300);
    };
    const disposable = editorInstance.onDidChangeModelContent(scheduleUpdate);
    return () => {
      disposable.dispose();
      clearTimeout(debounceTimer);
    };
  }, [editorInstance, execution.language]);

  // KNOWN LIMITATION, not something fixable here: if two people change the
  // language within the same sync round-trip, each independently decides
  // "the buffer's untouched, I'll swap in my new default" and calls
  // setValue() locally. y-monaco turns each local setValue into offset-based
  // ytext ops; Yjs's Y.Text CRDT then has two *concurrent* full-buffer
  // inserts to reconcile, and - correctly, per how any leaderless CRDT
  // merges concurrent inserts - keeps both rather than letting one clobber
  // the other, producing the two templates concatenated (verified with two
  // real browser clients switching language at the same moment). Swapping
  // this for a raw ytext.delete()+insert() doesn't avoid it either - same
  // root cause either way, it's Yjs's merge semantics, not this specific
  // API - and would reintroduce the *other*, already-fixed bug the comment
  // below describes. Once it happens, isUntouched below can never match
  // again for that buffer (concatenated text matches no known template),
  // so the dropdown looks "stuck" - that's what handleResetToDefault is
  // for: an explicit, unconditional way out that doesn't depend on
  // fuzzy-matching the current text at all.
  function handleLanguageChange(next: Language) {
    const ydoc = ydocRef.current;
    const yExecution = yExecutionRef.current;
    if (!ydoc || !yExecution || isViewOnly) return;

    // Only swap in the new default if the editor still holds the previous
    // language's untouched default (or is empty) - never overwrite real
    // code. Normalize line endings first: Monaco can feed \r\n back into
    // ytext, which would make an untouched default fail to match itself.
    const normalize = (s: string) => s.replace(/\r\n/g, "\n");
    const ytext = ydoc.getText("monaco");
    const previousLanguage = readExecutionState(yExecution).language;
    const currentText = normalize(ytext.toString());
    const isUntouched = currentText.length === 0 || currentText === normalize(defaultCodeFor(previousLanguage));

    ydoc.transact(() => yExecution.set("language", next));

    if (isUntouched) {
      // Via Monaco's model API, not ytext.delete()+insert() directly - the
      // latter hit a y-monaco edge case that left stale trailing lines in
      // the visible editor when replacing a longer snippet with a shorter one.
      editorInstance?.getModel()?.setValue(defaultCodeFor(next));
    }
  }

  // Unconditional reset, unlike the auto-swap above - confirmed first since
  // it discards whatever's in the (shared, room-wide) buffer, template or
  // real code, no fuzzy "does this look untouched" check involved. The
  // deliberate escape hatch for the rare concurrent-switch corruption
  // described above, and just a generically useful "start over" action.
  function handleResetToDefault() {
    if (isViewOnly || !editorInstance) return;
    const confirmed = window.confirm(
      `Reset the shared code to the default ${execution.language} template? This replaces what's in the editor for everyone in the room right now.`
    );
    if (!confirmed) return;
    editorInstance.getModel()?.setValue(defaultCodeFor(execution.language));
  }

  async function handleRun() {
    const ydoc = ydocRef.current;
    const yExecution = yExecutionRef.current;
    if (!ydoc || !yExecution || !identity || isViewOnly || !isExecutable(execution.language)) return;

    // Handled before touching yExecution: that state is shared, so a free
    // user's rejected run would otherwise show an error to the whole room.
    if (needsPro) {
      handleUpgrade();
      return;
    }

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

  async function handleUpgrade() {
    if (!session?.user) {
      signIn("github");
      return;
    }
    try {
      const res = await fetch("/api/paystack/checkout", { method: "POST" });
      const data = await res.json();
      if (res.ok && data.url) window.location.href = data.url;
    } catch {
      // Nothing to fall back to - the button just won't navigate.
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
  // Whoever clicks Run needs Pro for a Pro language, not the room's host.
  // Not flagged while the session is still loading, so a Pro user doesn't
  // see the lock flash on page load.
  const needsPro = isProLanguage(execution.language) && !isPro && sessionStatus !== "loading";
  const activeUsers = identity ? [identity, ...Object.values(remoteUsers)] : Object.values(remoteUsers);

  return (
    <div className={styles.container}>
      {roomFullReason && (
        <div className={styles.modalOverlay}>
          <div className={styles.modalCard}>
            <h2 className={styles.modalTitle}>Room is full</h2>
            <p className={styles.modalSubtitle}>{roomFullReason}</p>
            <div className={styles.modalActions}>
              <button type="button" className={styles.modalPrimaryButton} onClick={handleUpgrade}>
                {session?.user ? "Upgrade to Pro" : "Sign in with GitHub"}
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
          {!isViewOnly && isPro && (
            <button className={styles.copyButton} onClick={handleCopyViewLink}>
              {copiedViewLink ? "Copied!" : "Copy view-only link"}
            </button>
          )}
          {!isViewOnly && !isPro && sessionStatus !== "loading" && (
            <button
              className={styles.copyButton}
              onClick={handleUpgrade}
              title="View-only spectator links are a Pro feature - upgrade to create one"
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
            className={styles.resetButton}
            onClick={handleResetToDefault}
            disabled={isViewOnly}
            title={`Replace the shared code with the default ${execution.language} template`}
          >
            ↺ Reset
          </button>
          {isLivePreviewLanguage(execution.language) ? (
            <span className={styles.livePreviewBadge} title="Updates automatically as the code changes">
              ● Live preview
            </span>
          ) : (
            <button
              className={styles.runButton}
              onClick={handleRun}
              disabled={running || isViewOnly || !isExecutable(execution.language)}
              title={
                isViewOnly
                  ? "Read-only link - can't run code"
                  : !isExecutable(execution.language)
                    ? `Execution isn't supported for ${execution.language} yet`
                    : needsPro
                      ? `Running ${execution.language} is a Pro feature - upgrade to run it`
                      : undefined
              }
            >
              {running ? "Running…" : needsPro ? "Run 🔒" : "Run"}
            </button>
          )}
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

      <div className={isLivePreviewLanguage(execution.language) ? `${styles.body} ${styles.bodyPreview}` : styles.body}>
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

        {isLivePreviewLanguage(execution.language) ? (
          <div className={`${styles.outputWrap} ${styles.previewWrap}`}>
            <div className={styles.outputHeader}>
              <span>Preview</span>
            </div>
            {/* No allow-same-origin (opaque origin: no access to this app's
                cookies/storage, can't navigate the top page, can't open
                popups) and no CSP header option for srcDoc content - see
                buildPreviewDoc for the injected <meta> CSP that covers what
                the sandbox attribute alone doesn't (outbound network). */}
            <iframe
              title="Live HTML/CSS/JS preview"
              className={styles.previewFrame}
              sandbox="allow-scripts allow-modals"
              referrerPolicy="no-referrer"
              srcDoc={buildPreviewDoc(htmlPreviewSrc)}
            />
          </div>
        ) : (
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
                  {" · "}
                  {formatDuration(execution.result.durationMs)}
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
        )}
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
