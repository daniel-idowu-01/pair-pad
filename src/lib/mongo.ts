import { MongoClient, type Collection } from "mongodb";

/**
 * MongoDB access for the Next.js app - separate from server/collab-server.mjs
 * (its own process, own MongoClient). Same database: collab-server.mjs owns
 * "documents" (Yjs snapshots), this owns "rooms" (room history).
 */

const MONGODB_URI = process.env.MONGODB_URI ?? "mongodb://localhost:27018/pair-pad";

// Cached on globalThis, not a module-level variable: Next.js dev mode
// reloads route modules on every edit (HMR), which would otherwise open a
// fresh MongoClient - and a fresh connection pool - on every save.
const globalForMongo = globalThis as unknown as {
  pairPadMongoClientPromise?: Promise<MongoClient>;
};

function getClientPromise(): Promise<MongoClient> {
  if (!globalForMongo.pairPadMongoClientPromise) {
    const client = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 5_000 });
    globalForMongo.pairPadMongoClientPromise = client.connect();
  }
  return globalForMongo.pairPadMongoClientPromise;
}

export type RoomHistoryDoc = {
  _id: string; // `${ownerId}:${roomId}` - one row per (user, room) pair
  ownerId: string;
  ownerName: string | null;
  roomId: string;
  firstVisitedAt: Date;
  lastVisitedAt: Date;
};

export async function getRoomsCollection(): Promise<Collection<RoomHistoryDoc>> {
  const client = await getClientPromise();
  return client.db().collection<RoomHistoryDoc>("rooms");
}

// The same "documents" collection collab-server.mjs writes to - used here
// only to delete a room's saved state, never to read/write Yjs state.
export async function getDocumentsCollection(): Promise<Collection<{ _id: string }>> {
  const client = await getClientPromise();
  return client.db().collection<{ _id: string }>("documents");
}
