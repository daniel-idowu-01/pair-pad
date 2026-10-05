import { NextRequest, NextResponse } from "next/server";
import { activatePro, deactivatePro, getUserIdByCustomerCode, markPastDue } from "@/lib/billing";
import { logEvent } from "@/lib/analytics";
import { verifyWebhookSignature } from "@/lib/paystack";

// Paystack retries on any non-2xx response, so once the signature is valid
// this always acks with 200 - even for events we don't act on - to avoid
// pointless retry storms for things we intentionally ignore.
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
        // metadata.userId is only present on the original checkout transaction
        // (charge.success); subscription.create fires from the same signup and
        // typically shares it, but fall back to the customer-code link the
        // charge.success handler (or the redirect callback) already stored.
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
        // Unrecognized/irrelevant event - ack without acting.
        break;
    }
    return NextResponse.json({ received: true });
  } catch (err) {
    console.error(`Failed to process Paystack webhook event "${event}":`, err);
    // Still 200: the payload was valid, our own processing failed - a retry
    // won't fix a bug on our end, and we don't want Paystack hammering us.
    return NextResponse.json({ received: true });
  }
}
