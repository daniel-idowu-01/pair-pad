"use server";

import { headers } from "next/headers";
import { auth } from "@/auth";
import { logEvent, type EventType } from "@/lib/analytics";
import { checkRateLimit } from "@/lib/rateLimit";
import { createViewToken, decryptViewToken } from "@/lib/viewLink";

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

export async function createViewLink(roomId: string): Promise<string | null> {
  if (typeof roomId !== "string" || roomId.length === 0 || roomId.length > 200) return null;
  const session = await auth();
  if (session?.user?.plan !== "pro") return null;
  return createViewToken(roomId);
}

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

export async function trackEvent(
  type: ClientEventType,
  roomId: string,
  metadata: Record<string, string | number | boolean | null> = {}
) {
  if (!(CLIENT_EVENT_TYPES as readonly string[]).includes(type)) return;

  const clientKey = await getClientKey();
  if (!checkRateLimit(`track:${clientKey}`, RATE_LIMIT).allowed) return;

  const session = await auth();
  await logEvent(type, {
    roomId,
    userId: session?.user?.id ?? null,
    userName: session?.user?.name ?? null,
    metadata,
  });
}
