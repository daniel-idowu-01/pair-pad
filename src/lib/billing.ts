import type { Filter } from "mongodb";
import { getUsersCollection, type UserBillingDoc } from "@/lib/mongo";

// Single place that reads/writes plan state, so the app's session callback
// and the Paystack routes agree on what "Pro" means.

// How long past currentPeriodEnd a subscription still counts as active.
// Paystack charges renewals on the period end date and its webhooks can lag,
// so a paying user must never drop to free in that gap. Past this, a missed
// subscription.disable webhook can no longer leave someone on Pro forever.
// server/collab-server.mjs keeps its own copy of this rule (activeProFilter)
// since it can't import TypeScript - change both together.
export const PRO_GRACE_PERIOD_MS = 3 * 24 * 60 * 60 * 1000;

// currentPeriodEnd null means no billing date is known (it's only carried by
// some webhooks), so status alone decides - never revoke on a missing date.
export function isProActive(doc: Pick<UserBillingDoc, "plan" | "status" | "currentPeriodEnd"> | null, now = new Date()): boolean {
  if (doc?.plan !== "pro" || doc.status !== "active") return false;
  if (!doc.currentPeriodEnd) return true;
  return doc.currentPeriodEnd.getTime() + PRO_GRACE_PERIOD_MS > now.getTime();
}

// The same rule as isProActive, as a Mongo query - for counting or finding
// Pro users without loading every user document.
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

// Later subscription-lifecycle webhooks (create/disable, invoice failures)
// carry a Paystack customer, not our original checkout metadata - this finds
// the user a prior activatePro() call already linked to that customer.
export async function getUserIdByCustomerCode(customerCode: string): Promise<string | null> {
  const users = await getUsersCollection();
  const doc = await users.findOne({ paystackCustomerCode: customerCode });
  return doc?._id ?? null;
}

// currentPeriodEnd is overwritten even with null: a renewal's charge.success
// carries no billing date, and keeping the old one would revoke a paying
// user once it (plus grace) passed. null hands the decision back to status.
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

// A failed renewal charge isn't necessarily the end of the subscription
// (Paystack retries), so this doesn't drop plan to "free" outright - but
// getUserPlan() only treats status "active" as Pro, so access is suspended
// immediately regardless.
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
