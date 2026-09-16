import { NextRequest, NextResponse } from "next/server";

/**
 * Creates (or reuses) a Daily.co room for a pair-pad room, and hands back its
 * join URL. Daily's REST API needs a secret API key, so this has to happen
 * server-side - the room's video tab (SidePanel.tsx) calls this instead of
 * building a Daily URL itself.
 *
 * Replaces an earlier plain-iframe embed of meet.jit.si: Jitsi's public demo
 * server disconnects any embedded (non-meet.jit.si-origin) call after 5
 * minutes by design, to push embedders toward their paid "Jitsi as a
 * Service" product. Daily's free tier supports real embedding without that
 * cap, at the cost of needing an account/API key and this small bit of
 * server-side room provisioning.
 */

const DAILY_API_BASE = "https://api.daily.co/v1";
const ROOM_TTL_SECONDS = 60 * 60 * 24; // 1 day - Daily expires the room itself

function dailyRoomName(roomId: string): string {
  // Daily room names only allow letters, numbers, and hyphens - pair-pad's
  // own room ids (nanoid) can include underscores, so swap those out rather
  // than reject an otherwise-valid room.
  return `pairpad-${roomId}`.replace(/[^a-zA-Z0-9-]/g, "-");
}

export async function POST(req: NextRequest) {
  const apiKey = process.env.DAILY_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "Video calling isn't configured on this server yet." },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const { roomId } = (body ?? {}) as { roomId?: unknown };
  if (typeof roomId !== "string" || roomId.length === 0) {
    return NextResponse.json({ error: "`roomId` must be a non-empty string." }, { status: 400 });
  }

  const name = dailyRoomName(roomId);
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };

  try {
    // Reuse the room if an earlier visitor already created it.
    const existing = await fetch(`${DAILY_API_BASE}/rooms/${name}`, { headers });
    if (existing.ok) {
      const data = await existing.json();
      return NextResponse.json({ url: data.url });
    }

    const created = await fetch(`${DAILY_API_BASE}/rooms`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        name,
        privacy: "public",
        properties: {
          exp: Math.floor(Date.now() / 1000) + ROOM_TTL_SECONDS,
          eject_at_room_exp: true,
          enable_chat: false, // pair-pad already has its own chat
        },
      }),
    });

    if (!created.ok) {
      console.error("Daily room creation failed:", created.status, await created.text());
      return NextResponse.json({ error: "Could not create the video room." }, { status: 502 });
    }

    const data = await created.json();
    return NextResponse.json({ url: data.url });
  } catch (err) {
    console.error("Daily API request failed:", err);
    return NextResponse.json({ error: "Could not reach the video service." }, { status: 502 });
  }
}
