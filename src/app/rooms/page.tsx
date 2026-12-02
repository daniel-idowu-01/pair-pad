import { Suspense } from "react";
import Link from "next/link";
import UpgradeNotice from "@/app/UpgradeNotice";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { getRoomsCollection, type RoomHistoryDoc } from "@/lib/mongo";
import DeleteRoomButton from "./DeleteRoomButton";
import styles from "./rooms.module.css";

export default async function RoomsPage() {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) redirect("/");

  // Degrade to an unavailable state rather than crashing the page.
  let history: RoomHistoryDoc[] = [];
  let unavailable = false;
  try {
    const rooms = await getRoomsCollection();
    history = await rooms.find({ ownerId: userId }).sort({ lastVisitedAt: -1 }).limit(50).toArray();
  } catch (err) {
    console.error("Failed to load room history:", err);
    unavailable = true;
  }

  return (
    <div className={styles.container}>
      <div className={styles.card}>
        <div className={styles.headerRow}>
          <h1 className={styles.title}>My rooms</h1>
          <Link className={styles.newRoomLink} href="/">
            Home
          </Link>
        </div>

        <Suspense fallback={null}>
          <UpgradeNotice />
        </Suspense>

        {unavailable ? (
          <p className={styles.empty}>Room history is temporarily unavailable. Try again in a moment.</p>
        ) : history.length === 0 ? (
          <p className={styles.empty}>
            Rooms you visit while signed in show up here. Create or join one from the home page.
          </p>
        ) : (
          <ul className={styles.list}>
            {history.map((room) => (
              <li key={room._id} className={styles.row}>
                <Link className={styles.roomLink} href={`/room/${room.roomId}`}>
                  <span className={styles.roomId}>{room.roomId}</span>
                  <span className={styles.roomMeta}>last visited {room.lastVisitedAt.toLocaleString()}</span>
                </Link>
                <DeleteRoomButton roomId={room.roomId} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
