import { NextRequest, NextResponse } from "next/server";
import { activatePro, deactivatePro, getUserIdByCustomerCode, markPastDue } from "@/lib/billing";
import { logEvent } from "@/lib/analytics";
import { verifyWebhookSignature } from "@/lib/paystack";

// Always 200 once the signature is valid, so Paystack doesn't retry events we ignore or failed to process.
export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const signature = req.headers.get("x-paystack-signature");

  if (!verifyWebhookSignature(rawBody, signature)) {
    return NextResponse.json({ error: "Invalid signature." }, { status: 401 });
  }

  let payload: {
    event?: string;
    data?: {
      customer?: { email?: string; customer_code?: string };
      metadata?: { userId?: string };
      subscription_code?: string;
      next_payment_date?: string;
    };
  };
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const { event, data } = payload;
  const customerCode = data?.customer?.customer_code;

  try {
    switch (event) {
      case "charge.success":
      case "subscription.create": {
        // metadata.userId only comes with the checkout charge; otherwise use the stored customer code.
        const userId = data?.metadata?.userId ?? (customerCode ? await getUserIdByCustomerCode(customerCode) : null);
        if (userId) {
          await activatePro(userId, {
            email: data?.customer?.email ?? null,
            paystackCustomerCode: customerCode ?? null,
            subscriptionCode: data?.subscription_code ?? null,
            currentPeriodEnd: data?.next_payment_date ? new Date(data.next_payment_date) : null,
          });
          logEvent("pro_activated", { userId }).catch(() => {});
        } else {
          console.error(`Paystack ${event}: no userId could be resolved for customer ${customerCode}`);
        }
        break;
      }
      case "subscription.disable": {
        const userId = customerCode ? await getUserIdByCustomerCode(customerCode) : null;
        if (userId) {
          await deactivatePro(userId);
          logEvent("pro_deactivated", { userId }).catch(() => {});
        }
        break;
      }
      case "invoice.payment_failed": {
        const userId = customerCode ? await getUserIdByCustomerCode(customerCode) : null;
        if (userId) {
          await markPastDue(userId);
          logEvent("pro_past_due", { userId }).catch(() => {});
        }
        break;
      }
      default:
        break;
    }
    return NextResponse.json({ received: true });
  } catch (err) {
    console.error(`Failed to process Paystack webhook event "${event}":`, err);
    return NextResponse.json({ received: true });
  }
}
