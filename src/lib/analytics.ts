import crypto from "node:crypto";
import { getEventsCollection } from "@/lib/mongo";

/**
 * Usage tracking for the /admin page. One thing this deliberately does not
 * do: store message text, submitted source code, or execution output. Those
 * stay exactly as private as they are today - this only ever records that
 * an action happened (type, room, user if known, and small non-sensitive
 * details like language or message length), never its content.
 */
export const EVENT_TYPES = [
  "room_joined",
  "language_changed",
  "code_run",
  "code_reset",
  "chat_message_sent",
  "spectator_link_copied",
  "video_call_joined",
  "signed_in",
  "pro_checkout_started",
  "pro_activated",
  "pro_deactivated",
  "pro_past_due",
  "room_history_deleted",
  "admin_login_succeeded",
  "admin_login_failed",
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

export function isEventType(value: string): value is EventType {
  return (EVENT_TYPES as readonly string[]).includes(value);
}

// Never throws - analytics is a nice-to-have, not load-bearing, same
// position as recordRoomVisit in src/app/rooms/actions.ts. A logging bug
// shouldn't be able to break running code, joining a room, or paying.
export async function logEvent(
  type: EventType,
  fields: {
    roomId?: string | null;
    userId?: string | null;
    userName?: string | null;
    metadata?: Record<string, unknown>;
  } = {}
): Promise<void> {
  try {
    const events = await getEventsCollection();
    await events.insertOne({
      _id: crypto.randomUUID(),
      type,
      roomId: fields.roomId ?? null,
      userId: fields.userId ?? null,
      userName: fields.userName ?? null,
      metadata: fields.metadata ?? {},
      createdAt: new Date(),
    });
  } catch (err) {
    console.error(`Failed to log event "${type}":`, err);
  }
}
