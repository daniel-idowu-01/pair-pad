"use client";

import { useEffect, useRef, useState } from "react";
import type { UserIdentity } from "@/lib/identity";

/**
 * Peer-to-peer video/audio for a room - every participant connects directly
 * to every other participant (a mesh, no media server), signaled over a
 * second WebSocket connection to server/collab-server.mjs's /webrtc/<roomId>
 * path (see that file's handleSignalingConnection - a plain JSON relay,
 * fully independent of the Yjs sync connection this same room page also
 * holds). Fine for pair-pad's actual room sizes (pairing/interviews, a
 * handful of people) - a mesh's per-participant bandwidth/CPU cost grows
 * with room size, which is exactly why this wouldn't be the right call for
 * a room meant to hold dozens of people.
 *
 * Nothing here opens a socket or touches the camera/mic until `active` is
 * true (the room page only flips it on after an explicit "Join video call"
 * click) - consistent with every other camera/mic-adjacent gate already in
 * this app.
 *
 * STUN-only (Google's public server) - no TURN relay, since running one
 * (e.g. coturn) would be exactly the kind of new always-on server process
 * this feature was deliberately built to avoid. Peers behind symmetric NAT
 * or a restrictive corporate/campus firewall may fail to connect to each
 * other specifically, while everyone else in the room connects fine - see
 * README's Video calling section.
 */

const ICE_SERVERS: RTCIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];

type SignalPayload = RTCSessionDescriptionInit | { candidate: RTCIceCandidateInit };

type ServerMessage =
  | { type: "peers"; peers: { peerId: string; identity: UserIdentity | null }[] }
  | { type: "peer-joined"; peerId: string; identity: UserIdentity | null }
  | { type: "peer-left"; peerId: string }
  | { type: "signal"; from: string; data: SignalPayload };

type PeerState = {
  stream: MediaStream | null;
  identity: UserIdentity | null;
};

type MeshPeer = {
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
};

const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:1234";

export function useWebRTCMesh({
  roomId,
  identity,
  active,
}: {
  roomId: string;
  identity: UserIdentity | null;
  active: boolean;
}) {
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [peers, setPeers] = useState<Map<string, PeerState>>(new Map());
  const [micEnabled, setMicEnabled] = useState(true);
  const [camEnabled, setCamEnabled] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const localStreamRef = useRef<MediaStream | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const meshPeersRef = useRef<Map<string, MeshPeer>>(new Map());
  const myPeerIdRef = useRef<string | null>(null);
  const identityRef = useRef(identity);
  useEffect(() => {
    identityRef.current = identity;
  }, [identity]);

  useEffect(() => {
    if (!active) return;

    let cancelled = false;

    function setPeerState(peerId: string, patch: Partial<PeerState>) {
      setPeers((prev) => {
        const next = new Map(prev);
        next.set(peerId, { ...(next.get(peerId) ?? { stream: null, identity: null }), ...patch });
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
      const socket = socketRef.current;
      const from = myPeerIdRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN || !from) return;
      socket.send(JSON.stringify({ type: "signal", to, from, data }));
    }

    function closePeer(peerId: string) {
      meshPeersRef.current.get(peerId)?.pc.close();
      meshPeersRef.current.delete(peerId);
      removePeerState(peerId);
    }

    function createPeer(peerId: string, identity: UserIdentity | null, polite: boolean): MeshPeer {
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      const mesh: MeshPeer = { pc, polite, makingOffer: false, ignoreOffer: false };

      const stream = localStreamRef.current;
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
        setPeerState(peerId, { stream: event.streams[0] ?? null, identity });
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed" || pc.connectionState === "closed") {
          closePeer(peerId);
        }
      };

      setPeerState(peerId, { identity });
      meshPeersRef.current.set(peerId, mesh);
      return mesh;
    }

    async function handleSignal(peerId: string, data: SignalPayload) {
      const mesh = meshPeersRef.current.get(peerId);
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

    async function start() {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      } catch {
        if (!cancelled) setError("Could not access your camera/microphone. Check browser permissions.");
        return;
      }
      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      localStreamRef.current = stream;
      setLocalStream(stream);
      setError(null);

      const myPeerId = crypto.randomUUID();
      myPeerIdRef.current = myPeerId;

      const socket = new WebSocket(`${WS_URL}/webrtc/${roomId}`);
      socketRef.current = socket;

      socket.onopen = () => {
        if (cancelled) return;
        socket.send(
          JSON.stringify({ type: "join", peerId: myPeerId, identity: identityRef.current })
        );
      };

      socket.onmessage = (event) => {
        if (cancelled) return;
        let msg: ServerMessage;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        switch (msg.type) {
          case "peers":
            for (const peer of msg.peers) {
              // We just joined - offer to everyone already here.
              createPeer(peer.peerId, peer.identity, myPeerId < peer.peerId);
            }
            break;
          case "peer-joined":
            // They'll offer to us (their "peers" roster includes us); just
            // get a connection ready to receive it.
            createPeer(msg.peerId, msg.identity, myPeerId < msg.peerId);
            break;
          case "peer-left":
            closePeer(msg.peerId);
            break;
          case "signal":
            handleSignal(msg.from, msg.data).catch((err) => console.error("Signal handling failed:", err));
            break;
        }
      };

      socket.onerror = () => {
        if (!cancelled) setError("Could not reach the video signaling service.");
      };
    }

    start();

    return () => {
      cancelled = true;
      socketRef.current?.close();
      socketRef.current = null;
      // Reading meshPeersRef.current here is deliberate, not stale - it's a
      // plain Map this hook manages itself (not a React-rendered node), and
      // cleanup needs whatever peers actually exist at teardown time, not a
      // snapshot from when the effect started.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      for (const peerId of Array.from(meshPeersRef.current.keys())) closePeer(peerId);
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
      setLocalStream(null);
      setPeers(new Map());
      myPeerIdRef.current = null;
    };
  }, [active, roomId]);

  function toggleMic() {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !micEnabled;
    stream.getAudioTracks().forEach((t) => (t.enabled = next));
    setMicEnabled(next);
  }

  function toggleCam() {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !camEnabled;
    stream.getVideoTracks().forEach((t) => (t.enabled = next));
    setCamEnabled(next);
  }

  return { localStream, peers, micEnabled, camEnabled, toggleMic, toggleCam, error };
}
