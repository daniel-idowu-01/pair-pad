"use client";

import { useParams } from "next/navigation";
import RoomClient from "@/app/room/[roomId]/RoomClient";

// A view-only (spectator) link, created by createViewLink() in
// src/app/room/[roomId]/actions.ts. The token is the room id encrypted -
// see src/lib/viewLink.ts. The collab server decrypts it and serves this
// connection read-only; this page never learns the room id itself.
export default function ViewPage() {
  const { token } = useParams<{ token: string }>();
  return <RoomClient access={{ kind: "spectator", viewToken: token }} />;
}
