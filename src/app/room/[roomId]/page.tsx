"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import Editor, { OnMount, loader as monacoLoader } from "@monaco-editor/react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import type { editor as MonacoEditorNS } from "monaco-editor";
import {
  getServerThemeSnapshot,
  getThemeSnapshot,
  subscribeToTheme,
} from "@/lib/theme";
import { colorForSeed, identityFromSeed, type UserIdentity } from "@/lib/identity";
import {
  DISPLAY_LANGUAGES,
  defaultCodeFor,
  isExecutable,
  isLivePreviewLanguage,
  isProLanguage,
  type DisplayLanguage,
} from "@/lib/languages";
import { buildPreviewDoc } from "@/lib/htmlPreview";
import SidePanel, { type ChatMessage } from "./SidePanel";
import {
  IDLE_RUN,
  RUN_REQUEST_TIMEOUT_MS,
  RUN_STALE_AFTER_MS,
  isRunAbandoned,
  readLanguage,
  readRunState,
  type RunState,
} from "./runState";
import { recordRoomVisit } from "@/app/rooms/actions";
import { trackEvent } from "./actions";
import styles from "./room.module.css";

type Language = DisplayLanguage;

const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:1234";
const DEFAULT_LANGUAGE: Language = "javascript";

// "820ms" below 1s (where the extra precision is the useful part), "4.3s"
// above it (where nobody needs millisecond precision).
function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

// The run state and language are shared across every client in the room via
// a Y.Map on the same document used for the code - see runState.ts.

type ConnectionStatus = "connecting" | "connected" | "disconnected";

// Signed-in visitors use their verified email identity. Visitors who choose
// not to sign in can still pick a local display name and collaborate.
const NAME_STORAGE_KEY = "pairpad:display-name";

export default function RoomPage() {
  const params = useParams<{ roomId: string }>();
  const router = useRouter();
  const roomId = params.roomId;
  const theme = useSyncExternalStore(subscribeToTheme, getThemeSnapshot, getServerThemeSnapshot);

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
      const seed = session.user.email ?? session.user.name ?? "pairpad-user";
      return { name: session.user.name ?? session.user.email ?? "Pair Pad user", color: colorForSeed(seed) };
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

  // Unlike recordRoomVisit above, fires for every visitor including
  // anonymous ones - this is the only signal the admin page has for how
  // many people actually land in a room, not just signed-in "My rooms" use.
  useEffect(() => {
    if (roomId) trackEvent("room_joined", roomId, { isViewOnly }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId]);

  const [remoteUsers, setRemoteUsers] = useState<Record<number, UserIdentity>>({});
  const [copied, setCopied] = useState(false);
  const [copiedViewLink, setCopiedViewLink] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("connecting");
  // Set when the collab server rejects the join outright (room at capacity)
  // rather than just disconnecting - see server/collab-server.mjs.
  const [roomFullReason, setRoomFullReason] = useState<string | null>(null);
  const [run, setRun] = useState<RunState>(IDLE_RUN);
  const [language, setLanguage] = useState<Language>(DEFAULT_LANGUAGE);
  // Whether the provider has finished its initial sync with the server, and
  // every awareness client id currently present (including this one's) -
  // together they decide whether a "running" run's runner is still here.
  const [synced, setSynced] = useState(false);
  const [presentClientIds, setPresentClientIds] = useState<ReadonlySet<number>>(new Set());
  // Set by a timer RUN_STALE_AFTER_MS after this client first sees a run,
  // measured on this client's own clock so clock skew between machines
  // can't make a fresh run look stale.
  const [timedOutRunKey, setTimedOutRunKey] = useState<string | null>(null);
  // HTML/CSS/JS's live preview - client-side only, never touches yExecution.
  const [htmlPreviewSrc, setHtmlPreviewSrc] = useState("");
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [lastSeenChatCount, setLastSeenChatCount] = useState(0);

  const ydocRef = useRef<Y.Doc | null>(null);
  const yExecutionRef = useRef<Y.Map<unknown> | null>(null);
  const yChatRef = useRef<Y.Array<ChatMessage> | null>(null);
  const providerRef = useRef<WebsocketProvider | null>(null);
  const identityRef = useRef<UserIdentity | null>(null);

  // A run nobody is going to finish: its runner left, or it's gone
  // unanswered for too long. Only trusted while this client is connected
  // and synced - a disconnected client loses every remote awareness state,
  // which would otherwise make every run look abandoned.
  const runKey = run.status === "running" ? (run.runId ?? "legacy") : null;
  useEffect(() => {
    if (!runKey) return;
    const timer = setTimeout(() => setTimedOutRunKey(runKey), RUN_STALE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [runKey]);
  const runInterrupted =
    run.status === "running" &&
    synced &&
    connectionStatus === "connected" &&
    (timedOutRunKey === runKey || isRunAbandoned(run, presentClientIds));
  const running = run.status === "running" && !runInterrupted;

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
    setSynced(false);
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
    // Fires true after each (re)connect's initial sync, false on disconnect.
    provider.on("sync", (isSynced: boolean) => setSynced(isSynced));

    const updateRemoteUsers = () => {
      const next: Record<number, UserIdentity> = {};
      const states = provider.awareness.getStates();
      states.forEach((state, clientId) => {
        if (clientId === ydoc.clientID) return;
        const user = (state as { user?: UserIdentity }).user;
        if (user?.name && user?.color) next[clientId] = user;
      });
      setRemoteUsers(next);
      setPresentClientIds(new Set(states.keys()));
    };
    provider.awareness.on("change", updateRemoteUsers);
    updateRemoteUsers();

    const updateExecutionState = () => {
      setRun(readRunState(yExecution));
      setLanguage(readLanguage(yExecution));
    };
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

  // Debounced live preview for HTML/CSS/JS: reads from the same Yjs-synced
  // Monaco model everyone's editing, for local and remote edits alike.
  useEffect(() => {
    if (!editorInstance || !isLivePreviewLanguage(language)) return;
    // Seeds immediately on entering html mode, not just on future edits.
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
  }, [editorInstance, language]);

  // KNOWN LIMITATION: if two people change the language at nearly the same
  // moment, each locally swaps in their own new default, and Yjs's CRDT -
  // correctly, per how concurrent inserts merge - can keep both instead of
  // one clobbering the other, concatenating the two templates (verified
  // with two real clients). Once that happens isUntouched below can never
  // match again, so the dropdown looks stuck - handleResetToDefault is the
  // unconditional way out.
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
    const previousLanguage = readLanguage(yExecution);
    const currentText = normalize(ytext.toString());
    const isUntouched = currentText.length === 0 || currentText === normalize(defaultCodeFor(previousLanguage));

    ydoc.transact(() => yExecution.set("language", next));
    trackEvent("language_changed", roomId, { from: previousLanguage, to: next }).catch(() => {});

    if (isUntouched) {
      // Via Monaco's model API, not ytext.delete()+insert() directly - the
      // latter hit a y-monaco edge case that left stale trailing lines in
      // the visible editor when replacing a longer snippet with a shorter one.
      editorInstance?.getModel()?.setValue(defaultCodeFor(next));
    }
  }

  // Unconditional, unlike the auto-swap above - no "does this look
  // untouched" check, just a confirm and a full replace. The escape hatch
  // for the corruption described above.
  function handleResetToDefault() {
    if (isViewOnly || !editorInstance) return;
    const confirmed = window.confirm(
      `Reset the shared code to the default ${language} template? This replaces what's in the editor for everyone in the room right now.`
    );
    if (!confirmed) return;
    editorInstance.getModel()?.setValue(defaultCodeFor(language));
    trackEvent("code_reset", roomId, { language: language }).catch(() => {});
  }

  async function handleRun() {
    const ydoc = ydocRef.current;
    const yExecution = yExecutionRef.current;
    if (!ydoc || !yExecution || !identity || isViewOnly || running || !isExecutable(language)) return;

    // Handled before touching yExecution: that state is shared, so a free
    // user's rejected run would otherwise show an error to the whole room.
    if (needsPro) {
      handleUpgrade();
      return;
    }

    // Also replaces an interrupted run - see runInterrupted above.
    const runId = crypto.randomUUID();
    ydoc.transact(() => {
      yExecution.set("status", "running");
      yExecution.set("runId", runId);
      yExecution.set("runnerClientId", ydoc.clientID);
      yExecution.set("requestedBy", identity.name);
      yExecution.set("result", null);
      yExecution.set("error", null);
    });

    // Writes this run's outcome only if it's still the room's current run -
    // someone may have replaced it after it looked stale to them, and the
    // room may have been left (ydoc destroyed) while the request was out.
    const finishRun = (apply: () => void) => {
      if (ydocRef.current !== ydoc) return;
      ydoc.transact(() => {
        if (yExecution.get("runId") === runId) apply();
      });
    };

    try {
      const code = editorInstance?.getValue() ?? "";
      const res = await fetch("/api/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, language: readLanguage(yExecution), roomId }),
        signal: AbortSignal.timeout(RUN_REQUEST_TIMEOUT_MS),
      });
      const data = await res.json();
      finishRun(() => {
        if (!res.ok) {
          yExecution.set("status", "error");
          yExecution.set("error", data.error ?? `Request failed with status ${res.status}`);
        } else {
          yExecution.set("status", "done");
          yExecution.set("result", data);
        }
      });
    } catch (err) {
      const timedOut = err instanceof DOMException && err.name === "TimeoutError";
      finishRun(() => {
        yExecution.set("status", "error");
        yExecution.set(
          "error",
          timedOut ? "The execution service took too long to respond." : "Could not reach the execution service."
        );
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
    // Length only, never the text itself - see src/lib/analytics.ts.
    trackEvent("chat_message_sent", roomId, { messageLength: trimmed.length }).catch(() => {});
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
      router.push(`/sign-in?callbackUrl=${encodeURIComponent(`/room/${roomId}`)}`);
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
      trackEvent("spectator_link_copied", roomId).catch(() => {});
    } catch {
      // Same as handleCopyLink above - no fallback worth the complexity here.
    }
  }

  // Whoever clicks Run needs Pro for a Pro language, not the room's host.
  // Not flagged while the session is still loading, so a Pro user doesn't
  // see the lock flash on page load.
  const needsPro = isProLanguage(language) && !isPro && sessionStatus !== "loading";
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
                {session?.user ? "Upgrade to Pro" : "Sign in with email"}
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
            value={language}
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
            title={`Replace the shared code with the default ${language} template`}
          >
            ↺ Reset
          </button>
          {isLivePreviewLanguage(language) ? (
            <span className={styles.livePreviewBadge} title="Updates automatically as the code changes">
              ● Live preview
            </span>
          ) : (
            <button
              className={styles.runButton}
              onClick={handleRun}
              disabled={running || isViewOnly || !isExecutable(language)}
              title={
                isViewOnly
                  ? "Read-only link - can't run code"
                  : !isExecutable(language)
                    ? `Execution isn't supported for ${language} yet`
                    : needsPro
                      ? `Running ${language} is a Pro feature - upgrade to run it`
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
              <button
                className={styles.authButton}
                onClick={() => router.push(`/sign-in?callbackUrl=${encodeURIComponent(`/room/${roomId}`)}`)}
              >
                Sign in with email
              </button>
            )
          )}
        </div>
      </header>

      <div className={isLivePreviewLanguage(language) ? `${styles.body} ${styles.bodyPreview}` : styles.body}>
        <div className={styles.editorWrap} data-theme={theme}>
          {monacoReady ? (
            <Editor
              height="100%"
              language={language}
              theme={theme === "light" ? "vs" : "vs-dark"}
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

        {isLivePreviewLanguage(language) ? (
          <div className={`${styles.outputWrap} ${styles.previewWrap}`}>
            <div className={styles.outputHeader}>
              <span>Preview</span>
            </div>
            {/* See htmlPreview.ts for the sandbox/CSP isolation this relies on. */}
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
              {run.status !== "idle" && run.requestedBy && (
                <span className={styles.requestedBy}>run by {run.requestedBy}</span>
              )}
              {run.status === "done" && (
                <span className={styles.exitCode}>
                  exit code: {run.result.exitCode ?? "-"}
                  {run.result.timedOut && " (timed out)"}
                  {" · "}
                  {formatDuration(run.result.durationMs)}
                </span>
              )}
            </div>
            <pre className={styles.output}>
              {running && <span className={styles.placeholder}>Running…</span>}
              {runInterrupted && (
                <span className={styles.stderr}>
                  This run was interrupted - {run.requestedBy ?? "whoever started it"} left the room or it stopped
                  responding. Run it again to see output.
                </span>
              )}
              {run.status === "error" && <span className={styles.stderr}>{run.error}</span>}
              {run.status === "done" && (
                <>
                  {run.result.stdout}
                  {run.result.stderr && (
                    <span className={styles.stderr}>
                      {run.result.stdout ? "\n" : ""}
                      {run.result.stderr}
                    </span>
                  )}
                  {!run.result.stdout && !run.result.stderr && (
                    <span className={styles.placeholder}>(no output)</span>
                  )}
                </>
              )}
              {run.status === "idle" && (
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
