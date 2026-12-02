"use client";

import { useEffect, useRef, useState } from "react";
import type { UserIdentity } from "@/lib/identity";
import { useWebRTCMesh, type CallPhase, type PeerStatus } from "./useWebRTCMesh";
import { trackEvent } from "./actions";
import styles from "./room.module.css";

export type ChatMessage = {
  id: string;
  author: string;
  color: string;
  text: string;
  ts: number;
};

type SidePanelProps = {
  open: boolean;
  onClose: () => void;
  // null for a spectator (view-only link): they never learn the room id,
  // and the collab server drops their writes - so chat sending and video
  // are switched off rather than appearing to work.
  roomId: string | null;
  identity: UserIdentity | null;
  messages: ChatMessage[];
  onSendMessage: (text: string) => void;
};

type PanelTab = "chat" | "video";

const PEER_STATUS_SUFFIX: Record<PeerStatus, string> = {
  connecting: " · connecting…",
  connected: "",
  reconnecting: " · reconnecting…",
};

// The line under the video grid - null once there's nothing to say.
function callStatusText(phase: CallPhase, peerCount: number): string | null {
  switch (phase.kind) {
    case "acquiring-media":
      return "Waiting for camera/microphone access…";
    case "signaling":
      return phase.reconnecting ? "Lost the call connection - reconnecting…" : "Joining the call…";
    case "in-call":
      return peerCount === 0 ? "You're the only one here. Others will appear when they join." : null;
    default:
      return null;
  }
}

// A <video> bound to a MediaStream - srcObject isn't a plain HTML attribute,
// so it has to be set imperatively rather than passed as a prop.
function VideoTile({
  stream,
  label,
  color,
  muted,
}: {
  stream: MediaStream | null;
  label: string;
  color?: string;
  muted?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream;
  }, [stream]);

  return (
    <div className={styles.videoTile}>
      <video ref={videoRef} autoPlay playsInline muted={muted} className={styles.videoTileMedia} />
      <span className={styles.videoTileLabel} style={color ? { backgroundColor: color } : undefined}>
        {label}
      </span>
    </div>
  );
}

// Always rendered (visibility is CSS-only) so closing the panel doesn't
// drop an in-progress call or reset chat scroll.
export default function SidePanel({ open, onClose, roomId, identity, messages, onSendMessage }: SidePanelProps) {
  const [activeTab, setActiveTab] = useState<PanelTab>("chat");
  const [draft, setDraft] = useState("");
  const [joinedVideo, setJoinedVideo] = useState(false);
  const messagesRef = useRef<HTMLDivElement>(null);

  const isSpectator = roomId === null;
  const canChat = identity !== null && !isSpectator;

  // Not gated on activeTab too - switching to Chat must not drop the call.
  const mesh = useWebRTCMesh({ roomId: roomId ?? "", identity, active: joinedVideo && !isSpectator });

  useEffect(() => {
    const el = messagesRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || !canChat) return;
    onSendMessage(trimmed);
    setDraft("");
  }

  const remotePeers = Array.from(mesh.peers.entries());

  return (
    <div className={`${styles.sidePanel} ${open ? styles.sidePanelOpen : ""}`}>
      <div className={styles.panelHeader}>
        <div className={styles.panelTabs}>
          <button
            type="button"
            className={activeTab === "chat" ? styles.panelTabActive : styles.panelTab}
            onClick={() => setActiveTab("chat")}
          >
            Chat
          </button>
          <button
            type="button"
            className={activeTab === "video" ? styles.panelTabActive : styles.panelTab}
            onClick={() => setActiveTab("video")}
          >
            Video
          </button>
        </div>
        <button type="button" className={styles.panelCloseButton} onClick={onClose} aria-label="Close panel">
          ×
        </button>
      </div>

      <div className={styles.panelBody} hidden={activeTab !== "chat"}>
        <div className={styles.chatMessages} ref={messagesRef}>
          {messages.length === 0 && <p className={styles.placeholder}>No messages yet.</p>}
          {messages.map((m) => (
            <div key={m.id} className={styles.chatMessage}>
              <span className={styles.chatAuthor} style={{ color: m.color }}>
                {m.author}
              </span>
              <span className={styles.chatText}>{m.text}</span>
            </div>
          ))}
        </div>
        <form className={styles.chatForm} onSubmit={handleSubmit}>
          <input
            className={styles.chatInput}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={isSpectator ? "Chat is off on view-only links" : identity ? "Message" : "Pick a name to chat"}
            disabled={!canChat}
            maxLength={500}
          />
          <button className={styles.chatSendButton} type="submit" disabled={!canChat || !draft.trim()}>
            Send
          </button>
        </form>
      </div>

      <div className={styles.panelBody} hidden={activeTab !== "video"}>
        {isSpectator ? (
          <div className={styles.videoJoinWrap}>
            <p className={styles.modalSubtitle}>Video calls aren&apos;t available on view-only links.</p>
          </div>
        ) : joinedVideo && mesh.phase.kind === "failed" ? (
          <div className={styles.videoJoinWrap}>
            <p className={styles.stderr}>{mesh.phase.message}</p>
            <div className={styles.videoControls}>
              <button type="button" className={styles.modalPrimaryButton} onClick={mesh.retry}>
                Try again
              </button>
              <button type="button" className={styles.leaveCallButton} onClick={() => setJoinedVideo(false)}>
                Leave call
              </button>
            </div>
          </div>
        ) : joinedVideo ? (
          <>
            <div className={styles.videoGrid}>
              <VideoTile stream={mesh.localStream} label={`${identity?.name ?? "You"} (you)`} muted />
              {remotePeers.map(([peerId, peer]) => (
                <VideoTile
                  key={peerId}
                  stream={peer.stream}
                  label={`${peer.identity?.name ?? "Guest"}${PEER_STATUS_SUFFIX[peer.status]}`}
                  color={peer.identity?.color}
                />
              ))}
            </div>
            {callStatusText(mesh.phase, remotePeers.length) && (
              <p className={styles.placeholder}>{callStatusText(mesh.phase, remotePeers.length)}</p>
            )}
            <div className={styles.videoControls}>
              <button type="button" className={styles.copyButton} onClick={mesh.toggleMic} disabled={!mesh.localStream}>
                {mesh.micEnabled ? "Mute" : "Unmute"}
              </button>
              <button type="button" className={styles.copyButton} onClick={mesh.toggleCam} disabled={!mesh.localStream}>
                {mesh.camEnabled ? "Camera off" : "Camera on"}
              </button>
              <button type="button" className={styles.leaveCallButton} onClick={() => setJoinedVideo(false)}>
                Leave call
              </button>
            </div>
          </>
        ) : (
          <div className={styles.videoJoinWrap}>
            <p className={styles.modalSubtitle}>
              Video calling is peer-to-peer, directly between browsers in this room - no third-party call
              service involved. Joining will ask for camera/microphone access.
            </p>
            <button
              type="button"
              className={styles.modalPrimaryButton}
              onClick={() => {
                setJoinedVideo(true);
                if (roomId) trackEvent("video_call_joined", roomId).catch(() => {});
              }}
              disabled={!identity}
              title={identity ? undefined : "Pick a name first"}
            >
              Join video call
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
