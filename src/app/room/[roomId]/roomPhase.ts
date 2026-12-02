export type ProviderStatus = "connecting" | "connected" | "disconnected";

export type RoomPhase =
  | { kind: "loading-editor" }
  | { kind: "connecting" }
  | { kind: "syncing" }
  | { kind: "ready" }
  // Stays editable: Yjs merges local edits once the connection is back.
  | { kind: "reconnecting" }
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
