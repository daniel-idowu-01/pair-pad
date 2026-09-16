"use client";

import { useEffect, useRef, useState } from "react";
import type { UserIdentity } from "@/lib/identity";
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

// Rendered always (never conditionally unmounted) so toggling the panel
// closed doesn't drop an in-progress video call or reset the chat scroll
// position - visibility is CSS-only (see .sidePanel/.sidePanelOpen).
export default function SidePanel({ open, onClose, roomId, identity, messages, onSendMessage }: SidePanelProps) {
  const [activeTab, setActiveTab] = useState<PanelTab>("chat");
  const [draft, setDraft] = useState("");
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoLoading, setVideoLoading] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const messagesRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = messagesRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  // The room's Daily.co call is provisioned server-side (needs a secret API
  // key - see src/app/api/daily-room/route.ts) rather than built from a
  // fixed URL pattern client-side, unlike the earlier Jitsi embed.
  async function handleJoinVideo() {
    setVideoLoading(true);
    setVideoError(null);
    try {
      const res = await fetch("/api/daily-room", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not start the video call.");
      setVideoUrl(data.url);
    } catch (err) {
      setVideoError(err instanceof Error ? err.message : "Could not start the video call.");
    } finally {
      setVideoLoading(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    onSendMessage(trimmed);
    setDraft("");
  }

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
        {videoUrl ? (
          <iframe
            className={styles.videoFrame}
            src={videoUrl}
            allow="camera; microphone; fullscreen; display-capture; autoplay"
          />
        ) : (
          <div className={styles.videoJoinWrap}>
            <p className={styles.modalSubtitle}>
              Video calling is powered by Daily.co. Joining opens a call scoped to this room and will ask for
              camera/microphone access.
            </p>
            {videoError && <p className={styles.stderr}>{videoError}</p>}
            <button
              type="button"
              className={styles.modalPrimaryButton}
              onClick={handleJoinVideo}
              disabled={videoLoading}
            >
              {videoLoading ? "Starting…" : "Join video call"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
