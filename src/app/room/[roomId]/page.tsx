"use client";

import { useParams, useSearchParams } from "next/navigation";
import RoomClient from "./RoomClient";

export default function RoomPage() {
  const { roomId } = useParams<{ roomId: string }>();
  const legacyViewOnly = useSearchParams().get("view") === "1";
  return <RoomClient access={{ kind: "editor", roomId, legacyViewOnly }} />;
}
