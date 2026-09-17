"use client";

import { useTransition } from "react";
import { deleteRoomHistory } from "./actions";
import styles from "./rooms.module.css";

export default function DeleteRoomButton({ roomId }: { roomId: string }) {
  const [pending, startTransition] = useTransition();

  function handleClick() {
    const confirmed = window.confirm(
      `Delete saved data for room "${roomId}"? Removes it from your history and wipes what's saved - ` +
        `anyone still in the room keeps editing until everyone leaves, but it won't come back after that.`
    );
    if (!confirmed) return;
    startTransition(() => {
      deleteRoomHistory(roomId);
    });
  }

  return (
    <button type="button" className={styles.deleteButton} onClick={handleClick} disabled={pending}>
      {pending ? "Deleting…" : "Delete"}
    </button>
  );
}
