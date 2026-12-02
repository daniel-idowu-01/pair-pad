import type { Filter } from "mongodb";
import { getUsersCollection, type UserBillingDoc } from "@/lib/mongo";

// Renewals are charged on the end date and webhooks lag, so paying users must not drop to free in between. Mirrored in server/collab-server.mjs.
export const PRO_GRACE_PERIOD_MS = 3 * 24 * 60 * 60 * 1000;

export function isProActive(doc: Pick<UserBillingDoc, "plan" | "status" | "currentPeriodEnd"> | null, now = new Date()): boolean {
  if (doc?.plan !== "pro" || doc.status !== "active") return false;
  if (!doc.currentPeriodEnd) return true;
  return doc.currentPeriodEnd.getTime() + PRO_GRACE_PERIOD_MS > now.getTime();
}

export function activeProFilter(now = new Date()): Filter<UserBillingDoc> {
  return {
    plan: "pro",
    status: "active",
    $or: [
      { currentPeriodEnd: null },
      { currentPeriodEnd: { $gt: new Date(now.getTime() - PRO_GRACE_PERIOD_MS) } },
    ],
  };
}

export async function getUserPlan(userId: string): Promise<"free" | "pro"> {
  try {
    const users = await getUsersCollection();
    const doc = await users.findOne({ _id: userId });
    return isProActive(doc) ? "pro" : "free";
  } catch (err) {
    console.error(`Failed to read plan for user "${userId}":`, err);
    return "free";
  }
}

export async function getUserIdByCustomerCode(customerCode: string): Promise<string | null> {
  const users = await getUsersCollection();
  const doc = await users.findOne({ paystackCustomerCode: customerCode });
  return doc?._id ?? null;
}

// Overwritten even with null: keeping a stale date would revoke a user who just renewed.
export async function activatePro(
  userId: string,
  info: {
    email: string | null;
    paystackCustomerCode: string | null;
    subscriptionCode: string | null;
    currentPeriodEnd: Date | null;
  }
): Promise<void> {
  const users = await getUsersCollection();
  await users.updateOne(
    { _id: userId },
    {
      $set: {
        email: info.email,
        paystackCustomerCode: info.paystackCustomerCode,
        subscriptionCode: info.subscriptionCode,
        plan: "pro",
        status: "active",
        currentPeriodEnd: info.currentPeriodEnd,
        updatedAt: new Date(),
      },
    },
    { upsert: true }
  );
}

export async function deactivatePro(userId: string): Promise<void> {
  const users = await getUsersCollection();
  await users.updateOne(
    { _id: userId },
    { $set: { plan: "free", status: "cancelled", updatedAt: new Date() } },
    { upsert: true }
  );
}

export async function markPastDue(userId: string): Promise<void> {
  const users = await getUsersCollection();
  await users.updateOne(
    { _id: userId },
    {
      $set: { status: "past_due", updatedAt: new Date() },
      $setOnInsert: { plan: "free", email: null, paystackCustomerCode: null, subscriptionCode: null, currentPeriodEnd: null },
    },
    { upsert: true }
  );
}
