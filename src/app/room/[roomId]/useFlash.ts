"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * A flag that turns on, then back off after `durationMs` - for brief
 * confirmations like "Copied!". Triggering again while it's on restarts the
 * countdown (instead of an earlier timer cutting the new one short), and the
 * timer is cleared on unmount.
 */
export function useFlash(durationMs: number): [boolean, () => void] {
  const [on, setOn] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  const flash = useCallback(() => {
    clearTimeout(timerRef.current);
    setOn(true);
    timerRef.current = setTimeout(() => setOn(false), durationMs);
  }, [durationMs]);

  return [on, flash];
}
