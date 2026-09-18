import { getUsersCollection } from "@/lib/mongo";

// Single place that reads/writes plan state, so the app's session callback
// and the Paystack routes agree on what "Pro" means.
export async function getUserPlan(userId: string): Promise<"free" | "pro"> {
  try {
    const users = await getUsersCollection();
    const doc = await users.findOne({ _id: userId });
    return doc?.plan === "pro" && doc.status === "active" ? "pro" : "free";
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
