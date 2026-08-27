"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { useSession, signIn, signOut } from "next-auth/react";
import Editor, { OnMount } from "@monaco-editor/react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import type { editor as MonacoEditorNS } from "monaco-editor";
import { colorForSeed, generateUserIdentity, type UserIdentity } from "@/lib/identity";
import styles from "./room.module.css";

type Language = "javascript" | "python";

const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:1234";
const DEFAULT_SEED_CODE = `console.log("Hello from JavaScript!");`;

type ExecuteResponse = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
};

export default function RoomPage() {
  const params = useParams<{ roomId: string }>();
  const roomId = params.roomId;

  const [language, setLanguage] = useState<Language>("javascript");
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ExecuteResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editorInstance, setEditorInstance] = useState<MonacoEditorNS.IStandaloneCodeEditor | null>(
    null
  );
  const { data: session, status: sessionStatus } = useSession();
  const [anonymousIdentity] = useState<UserIdentity>(generateUserIdentity);
  const identity: UserIdentity = useMemo(() => {
    if (session?.user) {
      const seed = session.user.email ?? session.user.name ?? "github-user";
      return { name: session.user.name ?? "GitHub user", color: colorForSeed(seed) };
    }
    return anonymousIdentity;
  }, [session, anonymousIdentity]);
  const [remoteUsers, setRemoteUsers] = useState<Record<number, UserIdentity>>({});
  const [copied, setCopied] = useState(false);

  const handleEditorMount: OnMount = (editor) => {
    setEditorInstance(editor);
  };

  useEffect(() => {
    if (!editorInstance || !roomId) return;

    let cancelled = false;
    const ydoc = new Y.Doc();
    const provider = new WebsocketProvider(WS_URL, roomId, ydoc);
    const ytext = ydoc.getText("monaco");
    let binding: InstanceType<typeof import("y-monaco").MonacoBinding> | undefined;

    provider.awareness.setLocalStateField("user", identity);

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

    // Bind only once BOTH the (async) y-monaco module has loaded and the
    // initial sync with the server has completed, then seed default content
    // in the same synchronous tick as binding creation. Doing these
    // independently (as separate .then()/once() callbacks) left a window
    // where a fast typist could insert text into ytext before the seed
    // check ran, or vice versa, producing an interleaved CRDT mess in a
    // brand-new room.
    //
    // y-monaco statically imports the `monaco-editor` package, which touches
    // `window` at module scope — it can only be loaded in the browser, never
    // during Next.js's server render of this "use client" component.
    const syncPromise = new Promise<void>((resolve) => provider.once("sync", () => resolve()));

    Promise.all([import("y-monaco"), syncPromise]).then(([{ MonacoBinding }]) => {
      if (cancelled) return;
      const model = editorInstance.getModel();
      if (model) {
        binding = new MonacoBinding(ytext, model, new Set([editorInstance]), provider.awareness);
        if (ytext.length === 0) {
          ytext.insert(0, DEFAULT_SEED_CODE);
        }
      }
    });

    return () => {
      cancelled = true;
      provider.awareness.off("change", updateRemoteUsers);
      binding?.destroy();
      provider.destroy();
      ydoc.destroy();
    };
  }, [editorInstance, identity, roomId]);

  async function handleRun() {
    setRunning(true);
    setError(null);
    try {
      const code = editorInstance?.getValue() ?? "";
      const res = await fetch("/api/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, language }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? `Request failed with status ${res.status}`);
        setResult(null);
      } else {
        setResult(data);
      }
    } catch {
      setError("Could not reach the execution service.");
      setResult(null);
    } finally {
      setRunning(false);
    }
  }

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API unavailable (e.g. insecure context) — nothing to fall
      // back to that's worth the complexity for a portfolio project.
    }
  }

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
          <span className={styles.title}>Mini Google Docs — Code</span>
          <button className={styles.copyButton} onClick={handleCopyLink}>
            {copied ? "Copied!" : `Room: ${roomId}`}
          </button>
        </div>
        <div className={styles.controls}>
          <select
            className={styles.select}
            value={language}
            onChange={(e) => setLanguage(e.target.value as Language)}
          >
            <option value="javascript">JavaScript</option>
            <option value="python">Python</option>
          </select>
          <button className={styles.runButton} onClick={handleRun} disabled={running}>
            {running ? "Running…" : "Run"}
          </button>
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
          <Editor
            height="100%"
            language={language}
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
            {result && (
              <span className={styles.exitCode}>
                exit code: {result.exitCode ?? "—"}
                {result.timedOut && " (timed out)"}
              </span>
            )}
          </div>
          <pre className={styles.output}>
            {error && <span className={styles.stderr}>{error}</span>}
            {!error && result && (
              <>
                {result.stdout}
                {result.stderr && (
                  <span className={styles.stderr}>{result.stdout ? "\n" : ""}{result.stderr}</span>
                )}
                {!result.stdout && !result.stderr && (
                  <span className={styles.placeholder}>(no output)</span>
                )}
              </>
            )}
            {!error && !result && (
              <span className={styles.placeholder}>Run your code to see output here.</span>
            )}
          </pre>
        </div>
      </div>
    </div>
  );
}
