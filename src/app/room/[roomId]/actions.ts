"use server";

import { headers } from "next/headers";
import { auth } from "@/auth";
import { logEvent, type EventType } from "@/lib/analytics";
import { checkRateLimit } from "@/lib/rateLimit";

// Only events a client is actually allowed to report. Deliberately not the
// full EventType union - "pro_activated" etc. are set only from the
// Paystack webhook, never from a request a visitor's own browser can shape.
const CLIENT_EVENT_TYPES = [
  "room_joined",
  "language_changed",
  "code_reset",
  "chat_message_sent",
  "spectator_link_copied",
  "video_call_joined",
] as const satisfies readonly EventType[];
type ClientEventType = (typeof CLIENT_EVENT_TYPES)[number];

const RATE_LIMIT = { limit: 60, windowMs: 60_000 };

async function getClientKey(): Promise<string> {
  const h = await headers();
  const forwardedFor = h.get("x-forwarded-for");
  if (forwardedFor) return forwardedFor.split(",")[0].trim();
  return "unknown";
}

// Small, fixed metadata only - never free-form text. Each call site below
// passes exactly the fields that type needs (see EVENT_TYPES in analytics.ts
// for what each one means).
export async function trackEvent(
  type: ClientEventType,
  roomId: string,
  metadata: Record<string, string | number | boolean | null> = {}
) {
  if (!(CLIENT_EVENT_TYPES as readonly string[]).includes(type)) return;

  const clientKey = await getClientKey();
  if (!checkRateLimit(`track:${clientKey}`, RATE_LIMIT).allowed) return;

  const session = await auth();
  // logEvent never throws - see src/lib/analytics.ts.
  await logEvent(type, {
    roomId,
    userId: session?.user?.id ?? null,
    userName: session?.user?.name ?? null,
    metadata,
  });
}
