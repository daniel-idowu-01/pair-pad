"use client";

import { useEffect, useState } from "react";
import Editor, { OnMount } from "@monaco-editor/react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import type { editor as MonacoEditorNS } from "monaco-editor";
import styles from "./page.module.css";

type Language = "javascript" | "python";

// Every client currently shares one hardcoded document — real room routing
// (separate documents per shareable link) lands in Milestone 4.
const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:1234";
const ROOM_NAME = "default-document";
const DEFAULT_SEED_CODE = `console.log("Hello from JavaScript!");`;

type ExecuteResponse = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
};

export default function Home() {
  const [language, setLanguage] = useState<Language>("javascript");
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ExecuteResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editorInstance, setEditorInstance] = useState<MonacoEditorNS.IStandaloneCodeEditor | null>(
    null
  );

  const handleEditorMount: OnMount = (editor) => {
    setEditorInstance(editor);
  };

  useEffect(() => {
    if (!editorInstance) return;

    let cancelled = false;
    const ydoc = new Y.Doc();
    const provider = new WebsocketProvider(WS_URL, ROOM_NAME, ydoc);
    const ytext = ydoc.getText("monaco");
    let binding: InstanceType<typeof import("y-monaco").MonacoBinding> | undefined;

    // y-monaco statically imports the `monaco-editor` package, which touches
    // `window` at module scope — it can only be loaded in the browser, never
    // during Next.js's server render of this "use client" component.
    import("y-monaco").then(({ MonacoBinding }) => {
      if (cancelled) return;
      const model = editorInstance.getModel();
      if (model) {
        binding = new MonacoBinding(ytext, model, new Set([editorInstance]), provider.awareness);
      }
    });

    provider.once("sync", (isSynced: boolean) => {
      if (isSynced && ytext.length === 0) {
        ytext.insert(0, DEFAULT_SEED_CODE);
      }
    });

    return () => {
      cancelled = true;
      binding?.destroy();
      provider.destroy();
      ydoc.destroy();
    };
  }, [editorInstance]);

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

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <span className={styles.title}>Mini Google Docs — Code</span>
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
