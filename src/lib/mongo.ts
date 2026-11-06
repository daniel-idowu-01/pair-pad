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
  // Whether this visitor was on Pro at last visit - lets
  // server/collab-server.mjs's isRoomUnlocked() check plan status without
  // that process reading the "users" collection itself. Optional since rows
  // written before this field existed won't have it.
  visitorIsPro?: boolean;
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

export type UserBillingDoc = {
  _id: string; // session.user.id (the stable email:<address> identity)
  email: string | null;
  paystackCustomerCode: string | null;
  subscriptionCode: string | null;
  plan: "free" | "pro";
  status: "active" | "cancelled" | "past_due" | null;
  currentPeriodEnd: Date | null;
  updatedAt: Date;
};

export async function getUsersCollection(): Promise<Collection<UserBillingDoc>> {
  const client = await getClientPromise();
  return client.db().collection<UserBillingDoc>("users");
}

export type EmailOtpDoc = {
  _id: string;
  codeHash: string;
  attempts: number;
  expiresAt: Date;
  createdAt: Date;
};

export async function getEmailOtpsCollection(): Promise<Collection<EmailOtpDoc>> {
  const client = await getClientPromise();
  const collection = client.db().collection<EmailOtpDoc>("email_otps");
  await collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  return collection;
}

// Usage-analytics events for the /admin page - see src/lib/analytics.ts.
// Deliberately metadata only: no message text, no submitted source code, no
// execution output. Just that an action happened, by whom (if known), in
// which room, and a few non-sensitive details (language, exit code, message
// length).
export type EventDoc = {
  _id: string;
  type: string;
  roomId: string | null;
  userId: string | null;
  userName: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
};

export async function getEventsCollection(): Promise<Collection<EventDoc>> {
  const client = await getClientPromise();
  return client.db().collection<EventDoc>("events");
}
