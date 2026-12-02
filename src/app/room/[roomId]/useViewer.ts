"use client";

import { useEffect, useMemo, useState } from "react";
import { useSession } from "next-auth/react";
import { colorForSeed, identityFromSeed, type UserIdentity } from "@/lib/identity";

const NAME_STORAGE_KEY = "pairpad:display-name";
const MAX_NAME_LENGTH = 40;

export type SignedInUser = {
  id: string | null;
  name: string | null;
  email: string | null;
  image: string | null;
};

export type Viewer =
  | { kind: "loading" }
  | { kind: "anonymous-needs-name" }
  | { kind: "anonymous"; identity: UserIdentity; canRename: boolean }
  | { kind: "signed-in"; identity: UserIdentity; plan: "free" | "pro"; user: SignedInUser };

function readStoredName(): string | null {
  try {
    return localStorage.getItem(NAME_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredName(name: string) {
  try {
    localStorage.setItem(NAME_STORAGE_KEY, name);
  } catch {
  }
}

export function useViewer(nameOverride: string | null) {
  const { data: session, status } = useSession();

  // undefined = not read yet, null = nothing stored.
  const [storedName, setStoredName] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (nameOverride) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStoredName(readStoredName());
  }, [nameOverride]);

  const [renameRequested, setRenameRequested] = useState(false);

  const viewer = useMemo<Viewer>(() => {
    if (status === "loading") return { kind: "loading" };

    const sessionUser = status === "authenticated" ? session?.user : undefined;
    if (sessionUser) {
      const seed = sessionUser.email ?? sessionUser.name ?? "pairpad-user";
      return {
        kind: "signed-in",
        identity: {
          name: sessionUser.name ?? sessionUser.email ?? "Pair Pad user",
          color: colorForSeed(seed),
        },
        plan: sessionUser.plan === "pro" ? "pro" : "free",
        user: {
          id: sessionUser.id ?? null,
          name: sessionUser.name ?? null,
          email: sessionUser.email ?? null,
          image: sessionUser.image ?? null,
        },
      };
    }

    if (nameOverride) {
      return { kind: "anonymous", identity: { name: nameOverride, color: colorForSeed(nameOverride) }, canRename: false };
    }
    if (storedName === undefined) return { kind: "loading" };
    if (storedName === null) return { kind: "anonymous-needs-name" };
    return { kind: "anonymous", identity: { name: storedName, color: colorForSeed(storedName) }, canRename: true };
  }, [status, session, nameOverride, storedName]);

  const isRenaming = renameRequested && viewer.kind === "anonymous" && viewer.canRename;
  const showNamePrompt = viewer.kind === "anonymous-needs-name" || isRenaming;

  function setName(name: string) {
    writeStoredName(name);
    setStoredName(name);
    setRenameRequested(false);
  }

  return {
    viewer,
    identity: viewer.kind === "anonymous" || viewer.kind === "signed-in" ? viewer.identity : null,
    isSignedIn: viewer.kind === "signed-in",
    isPro: viewer.kind === "signed-in" && viewer.plan === "pro",
    showNamePrompt,
    isRenaming,
    startRename: () => setRenameRequested(true),
    cancelRename: () => setRenameRequested(false),
    saveName(rawName: string) {
      const trimmed = rawName.trim().slice(0, MAX_NAME_LENGTH);
      if (trimmed) setName(trimmed);
    },
    pickRandomName() {
      setName(identityFromSeed(crypto.randomUUID()).name);
    },
  };
}
