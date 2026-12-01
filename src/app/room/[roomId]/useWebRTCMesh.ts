"use client";

import { useEffect, useRef, useState } from "react";
import type { UserIdentity } from "@/lib/identity";

/**
 * Peer-to-peer video/audio - every participant connects directly to every
 * other (a mesh, no media server), signaled over a second WebSocket to
 * server/collab-server.mjs's /webrtc/<roomId> path. Fine for pair-pad's
 * room sizes; wouldn't scale to dozens of people.
 *
 * STUN-only, no TURN (see README's Video calling section) - peers behind
 * symmetric NAT or a strict firewall may fail to connect to each other.
 */

const ICE_SERVERS: RTCIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];
const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:1234";

// Signaling reconnects back off 1s, 2s, 4s, 8s, then 10s - about 35s in
// total before the call is marked failed.
const MAX_RECONNECT_ATTEMPTS = 6;
function reconnectDelayMs(attempt: number): number {
  return Math.min(1000 * 2 ** (attempt - 1), 10_000);
}

type SignalPayload = RTCSessionDescriptionInit | { candidate: RTCIceCandidateInit };

type ServerMessage =
  | { type: "peers"; peers: { peerId: string; identity: UserIdentity | null }[] }
  | { type: "peer-joined"; peerId: string; identity: UserIdentity | null }
  | { type: "peer-left"; peerId: string }
  | { type: "signal"; from: string; data: SignalPayload };

/**
 * The call as one state:
 *
 *   idle -> acquiring-media -> signaling -> in-call <-> signaling (reconnecting)
 *                    \               \
 *                     failed (media)  failed (signaling, after retries)
 */
export type CallPhase =
  | { kind: "idle" }
  | { kind: "acquiring-media" }
  // Connecting to the signaling server - for the first time, or again after
  // losing it mid-call (reconnecting: true).
  | { kind: "signaling"; reconnecting: boolean }
  | { kind: "in-call" }
  | { kind: "failed"; reason: "media" | "signaling"; message: string };

// "reconnecting" is ICE's transient "disconnected", which often recovers on
// its own; a peer whose connection fails outright is removed instead.
export type PeerStatus = "connecting" | "connected" | "reconnecting";

export type PeerState = {
  stream: MediaStream | null;
  identity: UserIdentity | null;
  status: PeerStatus;
};

type MeshPeer = {
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
};

const IDLE: CallPhase = { kind: "idle" };

function mediaErrorMessage(err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  switch (name) {
    case "NotAllowedError":
      return "Camera/microphone access was blocked. Allow it in your browser's site settings, then try again.";
    case "NotFoundError":
      return "No camera or microphone was found.";
    case "NotReadableError":
      return "Your camera or microphone is being used by another app.";
    default:
      return "Could not access your camera/microphone.";
  }
}

export function useWebRTCMesh({
  roomId,
  identity,
  active,
}: {
  roomId: string;
  identity: UserIdentity | null;
  active: boolean;
}) {
  const [phase, setPhase] = useState<CallPhase>(IDLE);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [peers, setPeers] = useState<Map<string, PeerState>>(new Map());
  const [micEnabled, setMicEnabled] = useState(true);
  const [camEnabled, setCamEnabled] = useState(true);
  // Bumped by retry() to restart the whole call from scratch.
  const [attemptKey, setAttemptKey] = useState(0);

  // Read at each (re)join rather than an effect dependency - a name change
  // shouldn't tear down a call in progress.
  const identityRef = useRef(identity);
  useEffect(() => {
    identityRef.current = identity;
  }, [identity]);

  useEffect(() => {
    if (!active) return;

    let cancelled = false;
    let socket: WebSocket | null = null;
    let myPeerId: string | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let failedAttempts = 0;
    let hasJoined = false;
    let stream: MediaStream | null = null;
    const meshPeers = new Map<string, MeshPeer>();

    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPhase({ kind: "acquiring-media" });

    function patchPeerState(peerId: string, patch: Partial<PeerState>) {
      setPeers((prev) => {
        const next = new Map(prev);
        next.set(peerId, { ...(next.get(peerId) ?? { stream: null, identity: null, status: "connecting" }), ...patch });
        return next;
      });
    }

    function removePeerState(peerId: string) {
      setPeers((prev) => {
        if (!prev.has(peerId)) return prev;
        const next = new Map(prev);
        next.delete(peerId);
        return next;
      });
    }

    function sendSignal(to: string, data: SignalPayload) {
      if (!socket || socket.readyState !== WebSocket.OPEN || !myPeerId) return;
      socket.send(JSON.stringify({ type: "signal", to, from: myPeerId, data }));
    }

    function closePeer(peerId: string) {
      meshPeers.get(peerId)?.pc.close();
      meshPeers.delete(peerId);
      removePeerState(peerId);
    }

    function closeAllPeers() {
      for (const peerId of Array.from(meshPeers.keys())) closePeer(peerId);
    }

    function createPeer(peerId: string, peerIdentity: UserIdentity | null, polite: boolean) {
      // A peer we already have (e.g. a duplicate peer-joined) - keep it.
      if (meshPeers.has(peerId)) return;
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      const mesh: MeshPeer = { pc, polite, makingOffer: false, ignoreOffer: false };

      if (stream) {
        for (const track of stream.getTracks()) pc.addTrack(track, stream);
      }

      pc.onnegotiationneeded = async () => {
        try {
          mesh.makingOffer = true;
          await pc.setLocalDescription();
          if (pc.localDescription) sendSignal(peerId, pc.localDescription);
        } catch (err) {
          console.error("Failed to create offer:", err);
        } finally {
          mesh.makingOffer = false;
        }
      };

      pc.onicecandidate = ({ candidate }) => {
        if (candidate) sendSignal(peerId, { candidate: candidate.toJSON() });
      };

      pc.ontrack = (event) => {
        patchPeerState(peerId, { stream: event.streams[0] ?? null });
      };

      pc.onconnectionstatechange = () => {
        switch (pc.connectionState) {
          case "connected":
            patchPeerState(peerId, { status: "connected" });
            break;
          case "disconnected":
            patchPeerState(peerId, { status: "reconnecting" });
            break;
          case "failed":
          case "closed":
            closePeer(peerId);
            break;
        }
      };

      meshPeers.set(peerId, mesh);
      patchPeerState(peerId, { identity: peerIdentity, status: "connecting" });
    }

    async function handleSignal(peerId: string, data: SignalPayload) {
      const mesh = meshPeers.get(peerId);
      if (!mesh) return;
      const { pc } = mesh;

      if ("candidate" in data) {
        try {
          await pc.addIceCandidate(data.candidate);
        } catch (err) {
          if (!mesh.ignoreOffer) console.error("Failed to add ICE candidate:", err);
        }
        return;
      }

      const offerCollision = data.type === "offer" && (mesh.makingOffer || pc.signalingState !== "stable");
      mesh.ignoreOffer = !mesh.polite && offerCollision;
      if (mesh.ignoreOffer) return;

      await pc.setRemoteDescription(data);
      if (data.type === "offer") {
        await pc.setLocalDescription();
        if (pc.localDescription) sendSignal(peerId, pc.localDescription);
      }
    }

    function connectSignaling() {
      if (cancelled) return;
      // A fresh id per connection, never reused: the server removes a peer
      // by id when its socket closes, so rejoining under the old id could
      // have the old socket's late close evict the new entry.
      const peerId = crypto.randomUUID();
      myPeerId = peerId;
      const ws = new WebSocket(`${WS_URL}/webrtc/${roomId}`);
      socket = ws;

      ws.onopen = () => {
        if (cancelled || socket !== ws) return;
        ws.send(JSON.stringify({ type: "join", peerId, identity: identityRef.current }));
      };

      ws.onmessage = (event) => {
        if (cancelled || socket !== ws) return;
        let msg: ServerMessage;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        switch (msg.type) {
          case "peers":
            // Joined (or rejoined) - offer to everyone already here.
            hasJoined = true;
            failedAttempts = 0;
            setPhase({ kind: "in-call" });
            for (const peer of msg.peers) createPeer(peer.peerId, peer.identity, peerId < peer.peerId);
            break;
          case "peer-joined":
            // They'll offer to us; just get a connection ready.
            createPeer(msg.peerId, msg.identity, peerId < msg.peerId);
            break;
          case "peer-left":
            closePeer(msg.peerId);
            break;
          case "signal":
            handleSignal(msg.from, msg.data).catch((err) => console.error("Signal handling failed:", err));
            break;
        }
      };

      // onclose also follows a failed connection attempt (after onerror), so
      // it's the single place both "lost it" and "couldn't reach it" land.
      ws.onclose = () => {
        if (cancelled || socket !== ws) return;
        socket = null;
        myPeerId = null;
        // The server has dropped us from the roster and told everyone else
        // we left, so these connections are dead either way - rejoining
        // rebuilds them from the fresh roster.
        closeAllPeers();
        failedAttempts += 1;
        if (failedAttempts > MAX_RECONNECT_ATTEMPTS) {
          setPhase({
            kind: "failed",
            reason: "signaling",
            message: "Could not reach the video signaling service.",
          });
          return;
        }
        setPhase({ kind: "signaling", reconnecting: hasJoined });
        reconnectTimer = setTimeout(connectSignaling, reconnectDelayMs(failedAttempts));
      };
    }

    async function start() {
      let acquired: MediaStream;
      try {
        acquired = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      } catch (err) {
        if (!cancelled) setPhase({ kind: "failed", reason: "media", message: mediaErrorMessage(err) });
        return;
      }
      if (cancelled) {
        acquired.getTracks().forEach((t) => t.stop());
        return;
      }
      stream = acquired;
      setLocalStream(acquired);
      setPhase({ kind: "signaling", reconnecting: false });
      connectSignaling();
    }

    start();

    return () => {
      cancelled = true;
      clearTimeout(reconnectTimer);
      socket?.close();
      socket = null;
      closeAllPeers();
      stream?.getTracks().forEach((t) => t.stop());
      setLocalStream(null);
      setPeers(new Map());
      // A rejoin gets fresh tracks, which start enabled - reset to match.
      setMicEnabled(true);
      setCamEnabled(true);
      setPhase(IDLE);
    };
  }, [active, roomId, attemptKey]);

  function toggleMic() {
    if (!localStream) return;
    const next = !micEnabled;
    localStream.getAudioTracks().forEach((t) => (t.enabled = next));
    setMicEnabled(next);
  }

  function toggleCam() {
    if (!localStream) return;
    const next = !camEnabled;
    localStream.getVideoTracks().forEach((t) => (t.enabled = next));
    setCamEnabled(next);
  }

  return {
    phase: active ? phase : IDLE,
    localStream,
    peers,
    micEnabled,
    camEnabled,
    toggleMic,
    toggleCam,
    retry: () => setAttemptKey((k) => k + 1),
  };
}
