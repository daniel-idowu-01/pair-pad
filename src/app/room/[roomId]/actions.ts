"use server";

import { headers } from "next/headers";
import { auth } from "@/auth";
import { logEvent, type EventType } from "@/lib/analytics";
import { checkRateLimit } from "@/lib/rateLimit";
import { createViewToken, decryptViewToken } from "@/lib/viewLink";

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

// Pro-only, and checked here rather than in the browser: the token is what
// makes a link view-only, so handing one out is the actual feature. The
// plan is read fresh on every auth() call (see src/auth.ts), so a lapsed
// subscription stops generating links immediately. Returns null when not
// allowed.
export async function createViewLink(roomId: string): Promise<string | null> {
  if (typeof roomId !== "string" || roomId.length === 0 || roomId.length > 200) return null;
  const session = await auth();
  if (session?.user?.plan !== "pro") return null;
  return createViewToken(roomId);
}

// room_joined for a spectator - the only event a view-only client reports.
// Takes the token, not a room id: a spectator's browser never learns the
// room id (that would let them edit), so it's resolved here instead.
export async function trackSpectatorJoined(viewToken: string) {
  const roomId = typeof viewToken === "string" ? decryptViewToken(viewToken) : null;
  if (!roomId) return;
  const clientKey = await getClientKey();
  if (!checkRateLimit(`track:${clientKey}`, RATE_LIMIT).allowed) return;
  const session = await auth();
  await logEvent("room_joined", {
    roomId,
    userId: session?.user?.id ?? null,
    userName: session?.user?.name ?? null,
    metadata: { isViewOnly: true },
  });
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
