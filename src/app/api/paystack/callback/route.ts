import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { activatePro } from "@/lib/billing";
import { verifyTransaction } from "@/lib/paystack";

export async function GET(req: NextRequest) {
  const reference = req.nextUrl.searchParams.get("reference");
  const session = await auth();
  const userId = session?.user?.id;

  if (!reference || !userId) {
    return NextResponse.redirect(new URL("/?upgrade_failed=1", req.url));
  }

  try {
    const result = await verifyTransaction(reference);
    if (result.status !== "success") {
      return NextResponse.redirect(new URL("/?upgrade_failed=1", req.url));
    }

    await activatePro(userId, {
      email: result.customer.email,
      paystackCustomerCode: result.customer.customer_code,
      subscriptionCode: result.subscription_code ?? null,
      currentPeriodEnd: null, // set by the subscription.create webhook, which carries the real billing date
    });

    return NextResponse.redirect(new URL("/rooms?upgraded=true", req.url));
  } catch (err) {
    console.error("Paystack callback verification failed:", err);
    return NextResponse.redirect(new URL("/?upgrade_failed=1", req.url));
  }
}
