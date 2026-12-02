"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { logEvent } from "@/lib/analytics";
import { getDocumentsCollection, getRoomsCollection } from "@/lib/mongo";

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
        },
        $setOnInsert: { firstVisitedAt: now },
      },
      { upsert: true }
    );
  } catch (err) {
    console.error(`Failed to record room visit for "${roomId}":`, err);
  }
}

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
