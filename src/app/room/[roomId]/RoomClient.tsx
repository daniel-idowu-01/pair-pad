"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { signOut } from "next-auth/react";
import Editor, { OnMount, loader as monacoLoader } from "@monaco-editor/react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import type { editor as MonacoEditorNS } from "monaco-editor";
import {
  getServerThemeSnapshot,
  getThemeSnapshot,
  subscribeToTheme,
} from "@/lib/theme";
import type { UserIdentity } from "@/lib/identity";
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
  isTemplatePristine,
  readLanguage,
  readRunState,
  type RunState,
} from "./runState";
import { useViewer } from "./useViewer";
import { useFlash } from "./useFlash";
import { REJECTION_CODES, phaseIndicator, roomPhase, type ProviderStatus } from "./roomPhase";
import { recordRoomVisit } from "@/app/rooms/actions";
import Logo from "@/app/Logo";
import { createViewLink, trackEvent, trackSpectatorJoined } from "./actions";
import styles from "./room.module.css";

type Language = DisplayLanguage;

const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:1234";
const DEFAULT_LANGUAGE: Language = "javascript";

function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

// Spectators never learn the room id - knowing it would let them open /room/<id> and edit.
export type RoomAccess =
  | { kind: "editor"; roomId: string; legacyViewOnly: boolean }
  | { kind: "spectator"; viewToken: string };

export default function RoomClient({ access }: { access: RoomAccess }) {
  const router = useRouter();
  const pathname = usePathname();
  const roomId = access.kind === "editor" ? access.roomId : null;
  const isSpectator = access.kind === "spectator";
  const collabRoomKey = access.kind === "editor" ? access.roomId : `view/${access.viewToken}`;
  const track = (type: Parameters<typeof trackEvent>[0], metadata?: Parameters<typeof trackEvent>[2]) => {
    if (roomId) trackEvent(type, roomId, metadata).catch(() => {});
  };
  const theme = useSyncExternalStore(subscribeToTheme, getThemeSnapshot, getServerThemeSnapshot);

  const [editorInstance, setEditorInstance] = useState<MonacoEditorNS.IStandaloneCodeEditor | null>(
    null
  );
  const [monacoReady, setMonacoReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    // Turbopack only bundles workers from literal new URL(...) calls, hence one per language.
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
  const searchParams = useSearchParams();
  const nameOverride = searchParams.get("name");
  const isViewOnly = isSpectator || (access.kind === "editor" && access.legacyViewOnly);

  const {
    viewer,
    identity,
    isSignedIn,
    isPro,
    showNamePrompt,
    isRenaming,
    startRename,
    cancelRename,
    saveName,
    pickRandomName,
  } = useViewer(nameOverride);
  const viewerLoading = viewer.kind === "loading";

  const userId = viewer.kind === "signed-in" ? viewer.user.id : null;
  useEffect(() => {
    if (userId && roomId) recordRoomVisit(roomId).catch(() => {});
  }, [userId, roomId]);

  useEffect(() => {
    if (access.kind === "spectator") trackSpectatorJoined(access.viewToken).catch(() => {});
    else trackEvent("room_joined", access.roomId, { isViewOnly }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collabRoomKey]);

  // Fetched before the click: Safari drops clipboard permission across a server round-trip.
  const [viewLinkToken, setViewLinkToken] = useState<string | null>(null);
  useEffect(() => {
    if (!isPro || !roomId || isViewOnly) return;
    let cancelled = false;
    createViewLink(roomId)
      .then((token) => {
        if (!cancelled) setViewLinkToken(token);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isPro, roomId, isViewOnly]);

  const [remoteUsers, setRemoteUsers] = useState<Record<number, UserIdentity>>({});
  const [copied, flashCopied] = useFlash(1500);
  const [copiedViewLink, flashCopiedViewLink] = useFlash(1500);
  const [providerStatus, setProviderStatus] = useState<ProviderStatus>("connecting");
  const [synced, setSynced] = useState(false);
  const [bound, setBound] = useState(false);
  const [rejection, setRejection] = useState<{ code: number; reason: string } | null>(null);
  const phase = roomPhase({
    editorReady: monacoReady && editorInstance !== null,
    providerStatus,
    synced,
    bound,
    rejection,
  });
  const canAct = phase.kind === "ready" && !isViewOnly;
  const indicator = phaseIndicator(phase);

  const [run, setRun] = useState<RunState>(IDLE_RUN);
  const [language, setLanguage] = useState<Language>(DEFAULT_LANGUAGE);
  const [presentClientIds, setPresentClientIds] = useState<ReadonlySet<number>>(new Set());
  // Timed on this client's own clock, so clock skew between machines can't make a fresh run look stale.
  const [timedOutRunKey, setTimedOutRunKey] = useState<string | null>(null);
  const [htmlPreviewSrc, setHtmlPreviewSrc] = useState("");
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [seenChatIds, setSeenChatIds] = useState<ReadonlySet<string>>(new Set());

  const ydocRef = useRef<Y.Doc | null>(null);
  const yExecutionRef = useRef<Y.Map<unknown> | null>(null);
  const yChatRef = useRef<Y.Array<ChatMessage> | null>(null);
  const providerRef = useRef<WebsocketProvider | null>(null);
  const identityRef = useRef<UserIdentity | null>(null);
  // Lets the edit observer ignore this client's own template writes.
  const applyingTemplateRef = useRef(false);

  // Only trusted while ready: a disconnected client loses all remote awareness, so every run would look abandoned.
  const runKey = run.status === "running" ? (run.runId ?? "legacy") : null;
  useEffect(() => {
    if (!runKey) return;
    const timer = setTimeout(() => setTimedOutRunKey(runKey), RUN_STALE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [runKey]);
  const runInterrupted =
    run.status === "running" &&
    phase.kind === "ready" &&
    (timedOutRunKey === runKey || isRunAbandoned(run, presentClientIds));
  const running = run.status === "running" && !runInterrupted;

  const unreadChatCount = panelOpen ? 0 : chatMessages.filter((m) => !seenChatIds.has(m.id)).length;

  function markChatSeen() {
    setSeenChatIds(new Set(chatMessages.map((m) => m.id)));
  }

  function toggleChatPanel() {
    markChatSeen();
    setPanelOpen((o) => !o);
  }

  function closeChatPanel() {
    markChatSeen();
    setPanelOpen(false);
  }

  const handleEditorMount: OnMount = (editor) => {
    setEditorInstance(editor);
  };

  useEffect(() => {
    identityRef.current = identity;
    if (identity) {
      providerRef.current?.awareness.setLocalStateField("user", identity);
    }
  }, [identity]);

  useEffect(() => {
    if (!editorInstance) return;

    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRejection(null);
    setProviderStatus("connecting");
    setSynced(false);
    setBound(false);
    const ydoc = new Y.Doc();
    const provider = new WebsocketProvider(WS_URL, collabRoomKey, ydoc);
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
    provider.on("status", ({ status }: { status: ProviderStatus }) => setProviderStatus(status));
    provider.on("closed", ({ code, reason }: { code: number; reason: string }) =>
      setRejection({ code, reason: reason || "The collaboration server refused the connection." })
    );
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

    // A local edit that isn't a template write clears "pristine" for the whole room.
    const markEdited = (event: Y.YTextEvent) => {
      if (!event.transaction.local || applyingTemplateRef.current) return;
      if (yExecution.get("pristine") !== false) yExecution.set("pristine", false);
    };
    ytext.observe(markEdited);

    // Bind and seed in one tick after the initial sync, so early keystrokes can't interleave with the seed insert.
    const syncPromise = new Promise<void>((resolve) => provider.once("sync", () => resolve()));

    Promise.all([import("y-monaco"), syncPromise]).then(([{ MonacoBinding }]) => {
      if (cancelled) return;
      const model = editorInstance.getModel();
      if (model) {
        binding = new MonacoBinding(ytext, model, new Set([editorInstance]), provider.awareness);
        if (ytext.length === 0 && !isViewOnly) {
          applyingTemplateRef.current = true;
          try {
            ydoc.transact(() => {
              ytext.insert(0, defaultCodeFor(DEFAULT_LANGUAGE));
              yExecution.set("language", DEFAULT_LANGUAGE);
              yExecution.set("status", "idle");
              yExecution.set("pristine", true);
            });
          } finally {
            applyingTemplateRef.current = false;
          }
        }
        setBound(true);
      }
    });

    return () => {
      cancelled = true;
      provider.awareness.off("change", updateRemoteUsers);
      yExecution.unobserve(updateExecutionState);
      yChat.unobserve(updateChatMessages);
      ytext.unobserve(markEdited);
      binding?.destroy();
      provider.destroy();
      ydoc.destroy();
      ydocRef.current = null;
      yExecutionRef.current = null;
      yChatRef.current = null;
      providerRef.current = null;
    };
  }, [editorInstance, collabRoomKey, isViewOnly]);

  useEffect(() => {
    if (!editorInstance || !isLivePreviewLanguage(language)) return;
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

  // Via Monaco's model, not ytext.delete()+insert(), which left stale lines behind in y-monaco.
  function applyTemplate(next: Language) {
    const ydoc = ydocRef.current;
    const yExecution = yExecutionRef.current;
    const model = editorInstance?.getModel();
    if (!ydoc || !yExecution || !model) return;
    applyingTemplateRef.current = true;
    try {
      model.setValue(defaultCodeFor(next));
      ydoc.transact(() => yExecution.set("pristine", true));
    } finally {
      applyingTemplateRef.current = false;
    }
  }

  // Concurrent switches can merge both templates; the room stays pristine, so the next switch or Reset replaces them.
  function handleLanguageChange(next: Language) {
    const ydoc = ydocRef.current;
    const yExecution = yExecutionRef.current;
    if (!ydoc || !yExecution || !canAct) return;

    const previousLanguage = readLanguage(yExecution);
    const untouched = isTemplatePristine(yExecution, ydoc.getText("monaco"));

    ydoc.transact(() => yExecution.set("language", next));
    track("language_changed", { from: previousLanguage, to: next });

    if (untouched) applyTemplate(next);
  }

  function handleResetToDefault() {
    if (!canAct || !editorInstance) return;
    const confirmed = window.confirm(
      `Reset the shared code to the default ${language} template? This replaces what's in the editor for everyone in the room right now.`
    );
    if (!confirmed) return;
    applyTemplate(language);
    track("code_reset", { language: language });
  }

  async function handleRun() {
    const ydoc = ydocRef.current;
    const yExecution = yExecutionRef.current;
    if (!ydoc || !yExecution || !identity || !canAct || running || !isExecutable(language)) return;

    // Checked before writing shared state, so a rejected run doesn't show an error to the whole room.
    if (needsPro) {
      handleUpgrade();
      return;
    }

    const runId = crypto.randomUUID();
    ydoc.transact(() => {
      yExecution.set("status", "running");
      yExecution.set("runId", runId);
      yExecution.set("runnerClientId", ydoc.clientID);
      yExecution.set("requestedBy", identity.name);
      yExecution.set("result", null);
      yExecution.set("error", null);
    });

    // Only writes if this is still the room's current run and the room is still open.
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
    track("chat_message_sent", { messageLength: trimmed.length });
  }

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      flashCopied();
    } catch {
    }
  }

  async function handleUpgrade() {
    if (!isSignedIn) {
      router.push(`/sign-in?callbackUrl=${encodeURIComponent(pathname)}`);
      return;
    }
    try {
      const res = await fetch("/api/paystack/checkout", { method: "POST" });
      const data = await res.json();
      if (res.ok && data.url) window.location.href = data.url;
    } catch {
    }
  }

  async function handleCopyViewLink() {
    if (!viewLinkToken) return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/view/${viewLinkToken}`);
      flashCopiedViewLink();
      track("spectator_link_copied");
    } catch {
    }
  }

  const needsPro = isProLanguage(language) && !isPro && !viewerLoading;
  const activeUsers: { user: UserIdentity; isSelf: boolean; clientId?: string }[] = [
    ...(identity ? [{ user: identity, isSelf: true }] : []),
    ...Object.entries(remoteUsers).map(([clientId, user]) => ({ user, isSelf: false, clientId })),
  ];
  const canRenameSelf = viewer.kind === "anonymous" && viewer.canRename;

  return (
    <div className={styles.container}>
      {phase.kind === "rejected" && (
        <div className={styles.modalOverlay}>
          <div className={styles.modalCard}>
            <h2 className={styles.modalTitle}>
              {phase.code === REJECTION_CODES.roomFull ? "Room is full" : "Can't open this room"}
            </h2>
            <p className={styles.modalSubtitle}>{phase.reason}</p>
            <div className={styles.modalActions}>
              {phase.code === REJECTION_CODES.roomFull ? (
                <button type="button" className={styles.modalPrimaryButton} onClick={handleUpgrade}>
                  {isSignedIn ? "Upgrade to Pro" : "Sign in with email"}
                </button>
              ) : (
                <Link className={styles.modalPrimaryButton} href="/">
                  Go to the home page
                </Link>
              )}
            </div>
          </div>
        </div>
      )}
      {showNamePrompt && phase.kind !== "rejected" && (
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
              {isRenaming ? "Change your name" : "What should we call you?"}
            </h2>
            {!isRenaming && (
              <p className={styles.modalSubtitle}>
                Shown to others in this room. Saved on this device so you won&apos;t be asked again.
              </p>
            )}
            <input
              name="name"
              className={styles.modalInput}
              defaultValue={viewer.kind === "anonymous" ? viewer.identity.name : ""}
              autoFocus
              required
              maxLength={40}
              placeholder="e.g. Ada Lovelace"
            />
            <div className={styles.modalActions}>
              {isRenaming ? (
                <button
                  type="button"
                  className={styles.modalSecondaryButton}
                  onClick={cancelRename}
                >
                  Cancel
                </button>
              ) : (
                <button type="button" className={styles.modalSecondaryButton} onClick={pickRandomName}>
                  Use a random name
                </button>
              )}
              <button type="submit" className={styles.modalPrimaryButton}>
                {isRenaming ? "Save" : "Continue"}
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
          <Link className={styles.title} href="/">
            <Logo className={styles.titleLogo} />
            <Logo variant="symbol" className={styles.titleSymbol} />
          </Link>
          {isViewOnly && <span className={styles.viewBadge}>Viewing (read-only)</span>}
          <button className={styles.copyButton} onClick={handleCopyLink}>
            {copied ? "Copied!" : roomId ? `Room: ${roomId}` : "Copy this view-only link"}
          </button>
          {!isViewOnly && isPro && (
            <button className={styles.copyButton} onClick={handleCopyViewLink} disabled={!viewLinkToken}>
              {copiedViewLink ? "Copied!" : "Copy view-only link"}
            </button>
          )}
          {!isViewOnly && !isPro && !viewerLoading && (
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
            data-status={indicator.dot}
            title={indicator.label}
          />
          <div className={styles.userList}>
            {activeUsers.map(({ user, isSelf, clientId }) => {
              const clickToRename = isSelf && canRenameSelf;
              return (
                <span
                  key={clientId ?? "self"}
                  className={styles.userChip}
                  style={{ backgroundColor: user.color, cursor: clickToRename ? "pointer" : undefined }}
                  title={clickToRename ? `${user.name} (click to change your name)` : user.name}
                  onClick={clickToRename ? startRename : undefined}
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
            disabled={!canAct}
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
            disabled={!canAct}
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
              disabled={running || !canAct || !isExecutable(language)}
              title={
                isViewOnly
                  ? "Read-only link - can't run code"
                  : phase.kind !== "ready"
                    ? indicator.label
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
          {viewer.kind === "signed-in" && (
            <a className={styles.myRoomsLink} href="/rooms">
              My rooms
            </a>
          )}
          {viewer.kind === "signed-in" ? (
            <button
              className={styles.authButton}
              onClick={() => signOut()}
              title={`Signed in as ${viewer.user.name ?? viewer.user.email}. Click to sign out.`}
            >
              {viewer.user.image && (
                // eslint-disable-next-line @next/next/no-img-element
                <img className={styles.avatar} src={viewer.user.image} alt="" />
              )}
              {viewer.user.name ?? "Signed in"}
            </button>
          ) : (
            !viewerLoading && (
              <button
                className={styles.authButton}
                onClick={() => router.push(`/sign-in?callbackUrl=${encodeURIComponent(pathname)}`)}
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
                readOnly: isViewOnly || !bound,
              }}
            />
          ) : (
            <div className={styles.editorLoading}>Loading editor…</div>
          )}
          {monacoReady && !bound && phase.kind !== "rejected" && (
            <div className={`${styles.editorLoading} ${styles.editorOverlay}`}>{indicator.label}</div>
          )}
        </div>

        {isLivePreviewLanguage(language) ? (
          <div className={`${styles.outputWrap} ${styles.previewWrap}`}>
            <div className={styles.outputHeader}>
              <span>Preview</span>
            </div>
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
