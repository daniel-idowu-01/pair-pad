"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { nanoid } from "nanoid";
import styles from "./landing.module.css";

export default function Home() {
  const router = useRouter();
  const [joinId, setJoinId] = useState("");

  function handleNewRoom() {
    router.push(`/room/${nanoid(8)}`);
  }

  function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    const id = joinId.trim();
    if (id) router.push(`/room/${encodeURIComponent(id)}`);
  }

  return (
    <div className={styles.container}>
      <div className={styles.card}>
        <h1 className={styles.title}>Mini Google Docs — Code</h1>
        <p className={styles.subtitle}>
          A real-time collaborative code editor with live sandboxed execution.
        </p>

        <button className={styles.primaryButton} onClick={handleNewRoom}>
          New room
        </button>

        <div className={styles.divider}>or</div>

        <form className={styles.joinForm} onSubmit={handleJoin}>
          <input
            className={styles.joinInput}
            placeholder="Enter a room code"
            value={joinId}
            onChange={(e) => setJoinId(e.target.value)}
          />
          <button className={styles.joinButton} type="submit" disabled={!joinId.trim()}>
            Join
          </button>
        </form>
      </div>
    </div>
  );
}
