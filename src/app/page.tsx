"use client";

import { useState } from "react";
import Editor from "@monaco-editor/react";
import styles from "./page.module.css";

type Language = "javascript" | "python";

const DEFAULT_CODE: Record<Language, string> = {
  javascript: `console.log("Hello from JavaScript!");`,
  python: `print("Hello from Python!")`,
};

type ExecuteResponse = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
};

export default function Home() {
  const [language, setLanguage] = useState<Language>("javascript");
  const [code, setCode] = useState(DEFAULT_CODE.javascript);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ExecuteResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  function handleLanguageChange(next: Language) {
    setLanguage(next);
    setCode(DEFAULT_CODE[next]);
    setResult(null);
    setError(null);
  }

  async function handleRun() {
    setRunning(true);
    setError(null);
    try {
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
            onChange={(e) => handleLanguageChange(e.target.value as Language)}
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
            value={code}
            onChange={(value) => setCode(value ?? "")}
            theme="vs-dark"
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
