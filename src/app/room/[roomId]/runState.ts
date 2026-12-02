import type * as Y from "yjs";
import { defaultCodeFor, normalizeLanguage, type DisplayLanguage } from "@/lib/languages";

export type ExecuteResponse = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  durationMs: number;
};

export type RunState =
  | { status: "idle" }
  | {
      status: "running";
      runId: string | null;
      runnerClientId: number | null;
      requestedBy: string | null;
    }
  | { status: "done"; requestedBy: string | null; result: ExecuteResponse }
  | { status: "error"; requestedBy: string | null; error: string };

export const IDLE_RUN: RunState = { status: "idle" };

// Longest sandbox limit is 15s; the runner's request times out first so it reports the error itself.
export const RUN_REQUEST_TIMEOUT_MS = 45_000;
export const RUN_STALE_AFTER_MS = 60_000;

const DEFAULT_LANGUAGE: DisplayLanguage = "javascript";

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function isExecuteResponse(value: unknown): value is ExecuteResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as ExecuteResponse).stdout === "string" &&
    typeof (value as ExecuteResponse).stderr === "string"
  );
}

export function readRunState(map: Y.Map<unknown>): RunState {
  const requestedBy = asString(map.get("requestedBy"));
  switch (map.get("status")) {
    case "running": {
      const runnerClientId = map.get("runnerClientId");
      return {
        status: "running",
        runId: asString(map.get("runId")),
        runnerClientId: typeof runnerClientId === "number" ? runnerClientId : null,
        requestedBy,
      };
    }
    case "done": {
      const result = map.get("result");
      return isExecuteResponse(result) ? { status: "done", requestedBy, result } : IDLE_RUN;
    }
    case "error":
      return { status: "error", requestedBy, error: asString(map.get("error")) ?? "The run failed." };
    default:
      return IDLE_RUN;
  }
}

export function readLanguage(map: Y.Map<unknown>): DisplayLanguage {
  return normalizeLanguage(map.get("language")) ?? DEFAULT_LANGUAGE;
}

export function isTemplatePristine(map: Y.Map<unknown>, text: Y.Text): boolean {
  const pristine = map.get("pristine");
  if (typeof pristine === "boolean") return pristine;
  // Rooms saved before the flag existed: compare with the template, ignoring Monaco's CRLF line endings.
  const normalize = (s: string) => s.replace(/\r\n/g, "\n");
  const current = normalize(text.toString());
  return current.length === 0 || current === normalize(defaultCodeFor(readLanguage(map)));
}

export function isRunAbandoned(run: RunState, presentClientIds: ReadonlySet<number>): boolean {
  if (run.status !== "running") return false;
  return run.runnerClientId === null || !presentClientIds.has(run.runnerClientId);
}
