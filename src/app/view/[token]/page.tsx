"use client";

import { useParams } from "next/navigation";
import RoomClient from "@/app/room/[roomId]/RoomClient";

export default function ViewPage() {
  const { token } = useParams<{ token: string }>();
  return <RoomClient access={{ kind: "spectator", viewToken: token }} />;
}
