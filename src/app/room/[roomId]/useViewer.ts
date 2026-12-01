"use client";

import { useEffect, useMemo, useState } from "react";
import { useSession } from "next-auth/react";
import { colorForSeed, identityFromSeed, type UserIdentity } from "@/lib/identity";

/**
 * Who is looking at the room, as one state instead of session status,
 * session.user, plan, a localStorage name and a URL override checked
 * separately at each use. Every "is this person signed in / Pro / named
 * yet" question on the room page should read from here.
 *
 * Signed-in visitors use their verified email identity. Visitors who choose
 * not to sign in can still pick a local display name and collaborate.
 */

const NAME_STORAGE_KEY = "pairpad:display-name";
const MAX_NAME_LENGTH = 40;

export type SignedInUser = {
  id: string | null;
  name: string | null;
  email: string | null;
  image: string | null;
};

export type Viewer =
  // The session hasn't resolved yet, or (for an anonymous visitor) the
  // stored name hasn't been read yet. Nothing that depends on identity or
  // plan should render as a decision in this state - no lock icons, no
  // sign-in button, no name prompt.
  | { kind: "loading" }
  | { kind: "anonymous-needs-name" }
  // canRename is false for a name forced by the URL (?name=, used by demo
  // recordings) - it isn't stored, so there's nothing to change.
  | { kind: "anonymous"; identity: UserIdentity; canRename: boolean }
  | { kind: "signed-in"; identity: UserIdentity; plan: "free" | "pro"; user: SignedInUser };

function readStoredName(): string | null {
  try {
    return localStorage.getItem(NAME_STORAGE_KEY);
  } catch {
    // Storage blocked (private mode, disabled site data) - ask for a name.
    return null;
  }
}

function writeStoredName(name: string) {
  try {
    localStorage.setItem(NAME_STORAGE_KEY, name);
  } catch {
    // Still used for this visit via state, just not remembered.
  }
}

export function useViewer(nameOverride: string | null) {
  const { data: session, status } = useSession();

  // undefined = haven't checked localStorage yet; null = checked, nothing
  // stored; string = a name is stored.
  const [storedName, setStoredName] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (nameOverride) return;
    // localStorage doesn't exist during SSR, so this can't run at module scope.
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

  // Derived rather than stored on its own, so a rename left open can't
  // outlive the state it applies to (e.g. the visitor signs in meanwhile).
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
