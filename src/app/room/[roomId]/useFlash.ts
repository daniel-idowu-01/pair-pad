"use client";

import { useCallback, useEffect, useRef, useState } from "react";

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
