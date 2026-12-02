/**
 * Where the room page is in its startup/connection lifecycle, as one value
 * instead of monaco-loaded, editor-mounted, provider-status, synced, bound
 * and rejected flags checked separately. roomPhase() is the only place the
 * raw signals are combined - everything else reads the phase.
 *
 *   loading-editor -> connecting -> syncing -> ready <-> reconnecting
 *                                    (any) -> rejected
 */

export type ProviderStatus = "connecting" | "connected" | "disconnected";

export type RoomPhase =
  // Monaco is still loading, or the editor hasn't mounted yet.
  | { kind: "loading-editor" }
  // Not connected to the collab server yet. y-websocket retries on its own,
  // so a failed first attempt stays here rather than being a dead end.
  | { kind: "connecting" }
  // Connected, but the initial sync or the editor binding isn't done - the
  // editor doesn't show the shared document yet.
  | { kind: "syncing" }
  // Connected, synced and bound: the only phase where shared actions run.
  | { kind: "ready" }
  // Was bound, then lost the connection. The editor stays editable: Yjs
  // keeps local edits and merges them in once the connection is back.
  | { kind: "reconnecting" }
  // The server refused the connection for good and y-websocket has stopped
  // retrying - see REJECTION_CODES for the codes server/collab-server.mjs
  // sends.
  | { kind: "rejected"; code: number; reason: string };

export const REJECTION_CODES = {
  roomFull: 4403,
  invalidViewLink: 4401,
} as const;

export function roomPhase(signals: {
  editorReady: boolean;
  providerStatus: ProviderStatus;
  synced: boolean;
  bound: boolean;
  rejection: { code: number; reason: string } | null;
}): RoomPhase {
  const { editorReady, providerStatus, synced, bound, rejection } = signals;
  if (rejection !== null) return { kind: "rejected", ...rejection };
  if (!editorReady) return { kind: "loading-editor" };
  if (providerStatus === "connected") return synced && bound ? { kind: "ready" } : { kind: "syncing" };
  return bound ? { kind: "reconnecting" } : { kind: "connecting" };
}

// Text for the header's status dot, plus which of its three colors to use.
export function phaseIndicator(phase: RoomPhase): { dot: ProviderStatus; label: string } {
  switch (phase.kind) {
    case "loading-editor":
      return { dot: "connecting", label: "Loading editor…" };
    case "connecting":
      return { dot: "connecting", label: "Connecting…" };
    case "syncing":
      return { dot: "connecting", label: "Syncing…" };
    case "ready":
      return { dot: "connected", label: "Connected" };
    case "reconnecting":
      return { dot: "disconnected", label: "Disconnected - reconnecting… Your edits will sync when it's back." };
    case "rejected":
      return { dot: "disconnected", label: "Not connected" };
  }
}
