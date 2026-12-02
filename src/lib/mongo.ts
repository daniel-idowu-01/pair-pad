import { MongoClient, type Collection } from "mongodb";

const MONGODB_URI = process.env.MONGODB_URI ?? "mongodb://localhost:27018/pair-pad";

// On globalThis so dev-mode HMR reloads don't open a new connection pool each time.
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

export type EmailOtpFailureDoc = {
  _id: string; // normalized email
  failures: number;
  expiresAt: Date; // end of the window that started at the first failure
};

export async function getEmailOtpFailuresCollection(): Promise<Collection<EmailOtpFailureDoc>> {
  const client = await getClientPromise();
  const collection = client.db().collection<EmailOtpFailureDoc>("email_otp_failures");
  await collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  return collection;
}

export type RevokedAdminSessionDoc = {
  _id: string; // sha256 of the token, hex
  expiresAt: Date;
};

export async function getRevokedAdminSessionsCollection(): Promise<Collection<RevokedAdminSessionDoc>> {
  const client = await getClientPromise();
  const collection = client.db().collection<RevokedAdminSessionDoc>("admin_revoked_sessions");
  await collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  return collection;
}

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
