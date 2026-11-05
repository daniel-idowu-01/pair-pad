import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { logEvent } from "@/lib/analytics";
import { initializeTransaction } from "@/lib/paystack";

export async function POST(req: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  const email = session?.user?.email;
  if (!userId || !email) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  const planCode = process.env.PAYSTACK_PLAN_CODE;
  if (!planCode) {
    console.error("PAYSTACK_PLAN_CODE is not set");
    return NextResponse.json({ error: "Billing is not configured." }, { status: 500 });
  }

  try {
    const { authorization_url } = await initializeTransaction({
      email,
      planCode,
      callbackUrl: new URL("/api/paystack/callback", req.url).toString(),
      // Echoed back on the charge.success webhook - the only reliable way to
      // map a Paystack event back to our own user id, since Paystack only
      // knows the customer's email/customer_code, not our internal user id.
      metadata: { userId },
    });
    logEvent("pro_checkout_started", { userId, userName: session.user?.name ?? null }).catch(() => {});
    return NextResponse.json({ url: authorization_url });
  } catch (err) {
    console.error("Paystack checkout initialization failed:", err);
    return NextResponse.json({ error: "Could not start checkout. Please try again." }, { status: 502 });
  }
}
