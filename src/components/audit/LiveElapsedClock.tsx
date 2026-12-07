"use client";

import React, { useEffect, useState } from "react";

/**
 * Isolated lightweight timer pill updating independently from parent audit views
 * so neither `/audit` nor the PDF canvas container re-renders on 100ms clock ticks.
 */
export function LiveElapsedClock({
  sessionKey,
  isRunning,
  totalMs,
  prefix,
  className,
}: {
  sessionKey: number;
  isRunning: boolean;
  totalMs: number;
  prefix?: string;
  className?: string;
}) {
  const [elapsedMs, setElapsedMs] = useState(isRunning ? 0 : totalMs);

  useEffect(() => {
    if (!isRunning) {
      const doneTimer = window.setTimeout(() => setElapsedMs(totalMs), 0);
      return () => window.clearTimeout(doneTimer);
    }

    const startedAt = performance.now();
    const resetTimer = window.setTimeout(() => setElapsedMs(0), 0);
    const id = window.setInterval(() => {
      setElapsedMs(Math.min(performance.now() - startedAt, totalMs));
    }, 100);

    return () => {
      window.clearTimeout(resetTimer);
      window.clearInterval(id);
    };
  }, [sessionKey, isRunning, totalMs]);

  return (
    <span aria-live="off" className={className}>
      {prefix ?? ""}
      {(elapsedMs / 1000).toFixed(1)}s
    </span>
  );
}
