"use client";
import { useEffect, useState } from "react";

/**
 * Current time that re-renders the page every `everyMs`, so time-based buttons
 * (e.g. "Manual check-in" once the class has started) appear without a page reload.
 */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}
