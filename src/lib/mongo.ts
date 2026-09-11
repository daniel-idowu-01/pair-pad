import { MongoClient, type Collection } from "mongodb";

/**
 * Shared MongoDB access for the Next.js app itself - separate from
 * server/collab-server.mjs, which is a different Node process with its own
 * MongoClient. Same database (same MONGODB_URI, same default), different
 * collections: collab-server.mjs owns "documents" (Yjs room snapshots,
 * keyed by room id), this owns "rooms" (signed-in users' room history, see
 * src/app/rooms/).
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

// Same "documents" collection server/collab-server.mjs writes Yjs snapshots
// to (see its saveDocState: { _id: <roomName>, state: Binary, updatedAt }) -
// used here only to delete a room's saved state by that room-name _id, never
// to read/write the Yjs state itself (that stays the collab server's job).
export async function getDocumentsCollection(): Promise<Collection<{ _id: string }>> {
  const client = await getClientPromise();
  return client.db().collection<{ _id: string }>("documents");
}
