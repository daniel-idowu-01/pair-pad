"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { useSession, signIn, signOut } from "next-auth/react";
import Editor, { OnMount } from "@monaco-editor/react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import type { editor as MonacoEditorNS } from "monaco-editor";
import { colorForSeed, identityFromSeed, type UserIdentity } from "@/lib/identity";
import styles from "./room.module.css";

type Language = "javascript" | "python";

const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:1234";
const DEFAULT_SEED_CODE = `console.log("Hello from JavaScript!");`;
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

export default function RoomPage() {
  const params = useParams<{ roomId: string }>();
  const roomId = params.roomId;

  const [editorInstance, setEditorInstance] = useState<MonacoEditorNS.IStandaloneCodeEditor | null>(
    null
  );
  const { data: session, status: sessionStatus } = useSession();
  // ?name=... lets a demo/screen-recording force a specific display name
  // (see docs/demo-recording/) instead of a random one - deterministic from
  // the URL itself, so unlike the random fallback below it's safe to compute
  // synchronously without a hydration-mismatch risk.
  const nameOverride = useSearchParams().get("name");
  const [randomIdentity, setRandomIdentity] = useState<UserIdentity | null>(null);
  useEffect(() => {
    if (nameOverride) return;
    // Deliberately generated after mount, not during the initial render: this
    // value gets rendered into the DOM (the user chip list, below), so it
    // must be identical between the server render and the client's hydration
    // render, or React's hydration check fails. useId() would satisfy that
    // (tried first, see git history) but it's deterministic by render-tree
    // position, so every fresh page load produces the *same* id - every
    // anonymous visitor would get the identical name and color, defeating the
    // purpose of a distinguishable identity. A real random source, applied
    // only after hydration has already completed, is correct here even
    // though the lint rule below generally (rightly) discourages
    // setState-in-effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRandomIdentity(identityFromSeed(crypto.randomUUID()));
  }, [nameOverride]);
  const anonymousIdentity: UserIdentity | null = useMemo(() => {
    if (nameOverride) return { name: nameOverride, color: colorForSeed(nameOverride) };
    return randomIdentity;
  }, [nameOverride, randomIdentity]);
  const identity: UserIdentity | null = useMemo(() => {
    if (session?.user) {
      const seed = session.user.email ?? session.user.name ?? "github-user";
      return { name: session.user.name ?? "GitHub user", color: colorForSeed(seed) };
    }
    return anonymousIdentity;
  }, [session, anonymousIdentity]);
  const [remoteUsers, setRemoteUsers] = useState<Record<number, UserIdentity>>({});
  const [copied, setCopied] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("connecting");
  const [execution, setExecution] = useState<ExecutionState>(IDLE_EXECUTION_STATE);

  const ydocRef = useRef<Y.Doc | null>(null);
  const yExecutionRef = useRef<Y.Map<unknown> | null>(null);

  const handleEditorMount: OnMount = (editor) => {
    setEditorInstance(editor);
  };

  useEffect(() => {
    if (!editorInstance || !roomId || !identity) return;

    let cancelled = false;
    const ydoc = new Y.Doc();
    const provider = new WebsocketProvider(WS_URL, roomId, ydoc);
    const ytext = ydoc.getText("monaco");
    const yExecution = ydoc.getMap("execution");
    ydocRef.current = ydoc;
    yExecutionRef.current = yExecution;
    let binding: InstanceType<typeof import("y-monaco").MonacoBinding> | undefined;

    provider.awareness.setLocalStateField("user", identity);
    provider.on("status", ({ status }: { status: ConnectionStatus }) => setConnectionStatus(status));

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
            ytext.insert(0, DEFAULT_SEED_CODE);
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
      binding?.destroy();
      provider.destroy();
      ydoc.destroy();
      ydocRef.current = null;
      yExecutionRef.current = null;
    };
  }, [editorInstance, identity, roomId]);

  function handleLanguageChange(next: Language) {
    const ydoc = ydocRef.current;
    const yExecution = yExecutionRef.current;
    if (!ydoc || !yExecution) return;
    ydoc.transact(() => yExecution.set("language", next));
  }

  async function handleRun() {
    const ydoc = ydocRef.current;
    const yExecution = yExecutionRef.current;
    if (!ydoc || !yExecution || !identity) return;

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

  const running = execution.status === "running";
  const activeUsers = identity ? [identity, ...Object.values(remoteUsers)] : Object.values(remoteUsers);

  return (
    <div className={styles.container}>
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
          <button className={styles.copyButton} onClick={handleCopyLink}>
            {copied ? "Copied!" : `Room: ${roomId}`}
          </button>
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
            {activeUsers.map((user, i) => (
              <span
                key={i}
                className={styles.userChip}
                style={{ backgroundColor: user.color }}
                title={user.name}
              >
                {user.name
                  .split(" ")
                  .map((w) => w[0])
                  .join("")}
              </span>
            ))}
          </div>
        </div>
        <div className={styles.controls}>
          <select
            className={styles.select}
            value={execution.language}
            onChange={(e) => handleLanguageChange(e.target.value as Language)}
          >
            <option value="javascript">JavaScript</option>
            <option value="python">Python</option>
          </select>
          <button className={styles.runButton} onClick={handleRun} disabled={running}>
            {running ? "Running…" : "Run"}
          </button>
          {/* 
          SIGN IN WITH GITHUB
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
          )} */}
        </div>
      </header>

      <div className={styles.body}>
        <div className={styles.editorWrap}>
          <Editor
            height="100%"
            language={execution.language}
            theme="vs-dark"
            onMount={handleEditorMount}
            options={{
              minimap: { enabled: false },
              fontSize: 14,
              automaticLayout: true,
            }}
          />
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
    </div>
  );
}
