import type * as Y from "yjs";
import { defaultCodeFor, normalizeLanguage, type DisplayLanguage } from "@/lib/languages";

/**
 * The room's shared "Run" state, stored on the Y.Map("execution") every
 * client already syncs. Modeled as one tagged union so a combination like
 * "done with no result" can't be represented - readRunState() is the only
 * place that turns the loosely-typed map back into one of these.
 *
 * Runs are owned: a "running" entry records which Yjs client started it, so
 * everyone else can tell a run still in progress from one whose runner left
 * mid-request (see isRunAbandoned) - previously that left the whole room
 * stuck on "Running…" with Run disabled, persisted across reloads.
 */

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
      // null only for runs written before runs had owners - always abandoned.
      runId: string | null;
      runnerClientId: number | null;
      requestedBy: string | null;
    }
  | { status: "done"; requestedBy: string | null; result: ExecuteResponse }
  | { status: "error"; requestedBy: string | null; error: string };

export const IDLE_RUN: RunState = { status: "idle" };

// Longest sandbox limit is 15s (src/lib/sandbox.ts), plus container startup.
// The runner gives up on its own request first, so in the normal case it
// reports the timeout itself before anyone else's stale timer fires.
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

// Stored on the same map for compatibility with rooms already saved that
// way, but read separately - the language isn't part of a run's state.
export function readLanguage(map: Y.Map<unknown>): DisplayLanguage {
  // A room saved before a language was removed can still hold its old id.
  return normalizeLanguage(map.get("language")) ?? DEFAULT_LANGUAGE;
}

// Whether the shared code is still an untouched language template - set
// true whenever a template is applied (room seed, language switch, reset)
// and false by the first real edit from any client. Stored on the same map
// for the same compatibility reason as the language.
export function isTemplatePristine(map: Y.Map<unknown>, text: Y.Text): boolean {
  const pristine = map.get("pristine");
  if (typeof pristine === "boolean") return pristine;
  // Rooms saved before the flag existed: fall back to comparing the text
  // with the current language's template. Normalize line endings first -
  // Monaco can feed \r\n back into ytext, which would make an untouched
  // template fail to match itself.
  const normalize = (s: string) => s.replace(/\r\n/g, "\n");
  const current = normalize(text.toString());
  return current.length === 0 || current === normalize(defaultCodeFor(readLanguage(map)));
}

// The runner's Yjs client is gone from awareness (it disconnected, closed
// the tab or reloaded - a reload gets a new client id), so nobody is going
// to write this run's result. Only meaningful while this client is itself
// connected and synced: a disconnected client drops all remote awareness.
export function isRunAbandoned(run: RunState, presentClientIds: ReadonlySet<number>): boolean {
  if (run.status !== "running") return false;
  return run.runnerClientId === null || !presentClientIds.has(run.runnerClientId);
}
