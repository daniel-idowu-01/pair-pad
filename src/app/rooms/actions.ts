"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { logEvent } from "@/lib/analytics";
import { getDocumentsCollection, getRoomsCollection } from "@/lib/mongo";

// Records/refreshes this room in the visitor's "My rooms" history - not
// ownership, any signed-in visitor gets it in their own history.
export async function recordRoomVisit(roomId: string) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId || !roomId) return;

  try {
    const rooms = await getRoomsCollection();
    const now = new Date();
    await rooms.updateOne(
      { _id: `${userId}:${roomId}` },
      {
        $set: {
          ownerId: userId,
          ownerName: session.user?.name ?? null,
          roomId,
          lastVisitedAt: now,
          // Denormalized so server/collab-server.mjs's isRoomUnlocked() can
          // check Pro status with the single findOne it already does,
          // without that process needing to read the "users" collection.
          visitorIsPro: session.user?.plan === "pro",
        },
        $setOnInsert: { firstVisitedAt: now },
      },
      { upsert: true }
    );
  } catch (err) {
    // History is a nice-to-have, not load-bearing - failing here shouldn't
    // block using the room.
    console.error(`Failed to record room visit for "${roomId}":`, err);
  }
}

// Removes a room from this user's history and wipes its saved content, so
// it comes back empty next time everyone's gone. Doesn't kick anyone
// currently connected out of a live session.
export async function deleteRoomHistory(roomId: string) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId || !roomId) return;

  try {
    const rooms = await getRoomsCollection();
    const documents = await getDocumentsCollection();
    await Promise.all([
      rooms.deleteOne({ _id: `${userId}:${roomId}` }),
      documents.deleteOne({ _id: roomId }),
    ]);
    logEvent("room_history_deleted", { roomId, userId, userName: session.user?.name ?? null }).catch(() => {});
    revalidatePath("/rooms");
  } catch (err) {
    console.error(`Failed to delete room "${roomId}":`, err);
  }
}
