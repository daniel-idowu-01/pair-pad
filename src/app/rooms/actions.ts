"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { getDocumentsCollection, getRoomsCollection } from "@/lib/mongo";

// Called from the room page (a client component) on mount when signed in -
// records/refreshes this room in the visitor's "My rooms" history. Not
// ownership: any signed-in visitor who opens a room gets it in their own
// history, matching how a room URL already works today (it's a capability,
// not a permission - there's no access control anywhere else in this app
// either, see deleteRoomHistory below).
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
        $set: { ownerId: userId, ownerName: session.user?.name ?? null, roomId, lastVisitedAt: now },
        $setOnInsert: { firstVisitedAt: now },
      },
      { upsert: true }
    );
  } catch (err) {
    // History is a nice-to-have, not load-bearing (same stance
    // server/collab-server.mjs takes on Mongo being unreachable) - a signed-in
    // user can still create/join/edit rooms normally even if this fails.
    console.error(`Failed to record room visit for "${roomId}":`, err);
  }
}

// Removes a room from *this user's* history and wipes its saved content in
// Mongo (server/collab-server.mjs's "documents" collection) so the room
// comes back empty next time everyone's gone. Anyone still actively
// connected keeps editing from the in-memory Y.Doc until the last of them
// disconnects - this doesn't (and can't, without a much bigger change to
// the collab server) kick anyone out of a live session.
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
    revalidatePath("/rooms");
  } catch (err) {
    console.error(`Failed to delete room "${roomId}":`, err);
  }
}
