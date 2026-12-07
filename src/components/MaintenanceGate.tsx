"use client";

import React, { useEffect, useState } from "react";

import { AppIcon } from "@/components/AppIcon";

/** Global maintenance interceptor wrapping pages cleanly during scheduled rulebook updates. */
export function MaintenanceGate({
  initialMaintenance,
  children,
}: {
  initialMaintenance: boolean;
  children: React.ReactNode;
}) {
  const [inMaintenance, setInMaintenance] = useState(initialMaintenance);

  useEffect(() => {
    if (initialMaintenance) return;
    let cancelled = false;
    fetch("/api/health", { cache: "no-store" })
      .then((res) => res.json())
      .then((data: { status?: string }) => {
        if (!cancelled && data.status === "maintenance") {
          setInMaintenance(true);
        }
      })
      .catch(() => {
        // Ignore transient offline health checks
      });
    return () => {
      cancelled = true;
    };
  }, [initialMaintenance]);

  if (!inMaintenance) {
    return <>{children}</>;
  }

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="min-h-screen w-full bg-surface text-on-surface flex items-center justify-center p-6 focus:outline-none"
    >
      <section className="max-w-lg w-full bg-surface-elevated border border-outline rounded-xl p-8 flex flex-col items-center text-center gap-4 shadow-sm">
        <div className="w-12 h-12 rounded-full bg-ochre-soft border border-ochre flex items-center justify-center text-ochre">
          <AppIcon name="engineering" className="w-6 h-6" />
        </div>
        <p className="font-mono text-mono-sm text-terracotta uppercase tracking-wider">
          Scheduled Compliance Maintenance
        </p>
        <h1 className="font-display text-headline-lg text-on-surface">
          AquaGate is temporarily paused
        </h1>
        <p className="font-body text-body-md text-on-surface-variant">
          We are updating our regulatory rulebook and verification pipeline. Your archived audit history in this browser remains intact; pre-harvest clearances will resume shortly.
        </p>
        <p className="font-mono text-mono-sm text-on-surface-variant pt-2 border-t border-outline w-full">
          Status: HTTP 503 · Maintenance Mode Active
        </p>
      </section>
    </main>
  );
}
