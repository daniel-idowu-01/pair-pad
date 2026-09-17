"use client";

import { useEffect, useRef, useState } from "react";
import type { UserIdentity } from "@/lib/identity";
import { useWebRTCMesh } from "./useWebRTCMesh";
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
  roomId: string;
  identity: UserIdentity | null;
  messages: ChatMessage[];
  onSendMessage: (text: string) => void;
};

type PanelTab = "chat" | "video";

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

// Rendered always (never conditionally unmounted) so toggling the panel
// closed doesn't drop an in-progress video call or reset the chat scroll
// position - visibility is CSS-only (see .sidePanel/.sidePanelOpen).
export default function SidePanel({ open, onClose, roomId, identity, messages, onSendMessage }: SidePanelProps) {
  const [activeTab, setActiveTab] = useState<PanelTab>("chat");
  const [draft, setDraft] = useState("");
  const [joinedVideo, setJoinedVideo] = useState(false);
  const messagesRef = useRef<HTMLDivElement>(null);

  // `active` is joinedVideo alone, not also gated on activeTab === "video" -
  // switching to Chat must not drop an in-progress call, same reasoning as
  // this panel staying mounted across open/close (see comment above).
  const mesh = useWebRTCMesh({ roomId, identity, active: joinedVideo });

  useEffect(() => {
    const el = messagesRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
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
            placeholder={identity ? "Message" : "Pick a name to chat"}
            disabled={!identity}
            maxLength={500}
          />
          <button className={styles.chatSendButton} type="submit" disabled={!identity || !draft.trim()}>
            Send
          </button>
        </form>
      </div>

      <div className={styles.panelBody} hidden={activeTab !== "video"}>
        {joinedVideo ? (
          <>
            <div className={styles.videoGrid}>
              <VideoTile stream={mesh.localStream} label={`${identity?.name ?? "You"} (you)`} muted />
              {remotePeers.map(([peerId, peer]) => (
                <VideoTile
                  key={peerId}
                  stream={peer.stream}
                  label={peer.identity?.name ?? "Guest"}
                  color={peer.identity?.color}
                />
              ))}
            </div>
            {mesh.error && <p className={styles.stderr}>{mesh.error}</p>}
            <div className={styles.videoControls}>
              <button type="button" className={styles.copyButton} onClick={mesh.toggleMic}>
                {mesh.micEnabled ? "Mute" : "Unmute"}
              </button>
              <button type="button" className={styles.copyButton} onClick={mesh.toggleCam}>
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
              onClick={() => setJoinedVideo(true)}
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
