import crypto from "node:crypto";

/**
 * Thin wrapper around Paystack's REST API. Plain fetch, no SDK - the surface
 * area needed here (initialize, verify, webhook signature) is small enough
 * that a dependency isn't worth it.
 */

const PAYSTACK_API = "https://api.paystack.co";

function secretKey(): string {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key) throw new Error("PAYSTACK_SECRET_KEY is not set");
  return key;
}

export type InitializeTransactionResult = {
  authorization_url: string;
  access_code: string;
  reference: string;
};

export async function initializeTransaction(params: {
  email: string;
  planCode: string;
  callbackUrl: string;
  metadata?: Record<string, unknown>;
}): Promise<InitializeTransactionResult> {
  const res = await fetch(`${PAYSTACK_API}/transaction/initialize`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      email: params.email,
      plan: params.planCode,
      callback_url: params.callbackUrl,
      metadata: params.metadata,
    }),
  });
  const body = await res.json();
  if (!res.ok || !body?.status) {
    throw new Error(body?.message ?? `Paystack initialize failed with status ${res.status}`);
  }
  return body.data as InitializeTransactionResult;
}

export type VerifyTransactionResult = {
  status: "success" | "failed" | "abandoned" | string;
  reference: string;
  customer: { email: string; customer_code: string };
  plan?: string;
  authorization?: { authorization_code: string };
  // Present when the transaction created/renewed a subscription.
  subscription_code?: string;
};

export async function verifyTransaction(reference: string): Promise<VerifyTransactionResult> {
  const res = await fetch(`${PAYSTACK_API}/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${secretKey()}` },
  });
  const body = await res.json();
  if (!res.ok || !body?.status) {
    throw new Error(body?.message ?? `Paystack verify failed with status ${res.status}`);
  }
  return body.data as VerifyTransactionResult;
}

// Paystack signs webhook bodies with HMAC-SHA512 over the raw (unparsed)
// request body, using the secret key - must run on the raw string, not a
// re-serialized object, or the hash won't match.
export function verifyWebhookSignature(rawBody: string, signatureHeader: string | null): boolean {
  if (!signatureHeader) return false;
  const expected = Buffer.from(
    crypto.createHmac("sha512", secretKey()).update(rawBody).digest("hex")
  );
  const actual = Buffer.from(signatureHeader);
  // timingSafeEqual throws on length mismatch rather than returning false -
  // a malformed/garbage header must not crash the route.
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}
