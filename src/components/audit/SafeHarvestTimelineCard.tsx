"use client";

import React from "react";
import { AppIcon } from "@/components/AppIcon";
import type { AuditRunResult, SafeHarvestTimeline } from "@/types/audit";

/** Four-step Safe Harvest Date timeline card displayed when a withdrawal or post-hold retest window applies. */
export function SafeHarvestTimelineCard({
  timeline,
  audit,
}: {
  timeline: SafeHarvestTimeline;
  audit: AuditRunResult;
}) {
  const hasDoc03Claim =
    audit.extracted.inputsUsed.length > 0 ||
    (audit.extracted.documentClaims ?? []).some((c) => c.docType === "input_log") ||
    audit.files.some((f) => /03|input|medicine/i.test(f));

  return (
    <div className="rounded-lg border border-ochre/65 bg-ochre-soft/65 p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <AppIcon name="event_upcoming" className="w-[19px] h-[19px] text-ochre shrink-0" />
          <h2 className="font-title text-title-md text-on-ochre-soft">
            Safe Harvest Date Calculator ({timeline.drugName} · {timeline.withdrawalDays}-Day Withdrawal)
          </h2>
        </div>
        <span className="font-mono text-[11px] px-2.5 py-0.5 rounded-full bg-surface-elevated border border-ochre/50 text-on-ochre-soft">
          Planned Harvest {timeline.plannedHarvestDate} is {timeline.daysShort}d too early
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
        <div className="bg-surface-elevated border border-outline rounded p-2.5 flex flex-col gap-0.5">
          <span className="font-mono text-[10px] uppercase text-on-surface-variant">
            {timeline.drugAppliedDateVerified === false ? "1. Est. Baseline Date" : "1. Drug Applied"}
          </span>
          <span className="font-mono text-mono-md text-on-surface font-semibold tabular-nums">
            {timeline.drugAppliedDateVerified === false
              ? hasDoc03Claim
                ? "Application date unverified (Doc 03)"
                : "Unverified (Doc 03 omitted)"
              : timeline.drugAppliedDate}
          </span>
        </div>

        <div className="bg-surface-elevated border border-outline rounded p-2.5 flex flex-col gap-0.5">
          <span className="font-mono text-[10px] uppercase text-on-surface-variant">
            2. Withdrawal Complete
          </span>
          <span className="font-mono text-mono-md text-on-surface font-semibold tabular-nums">
            {timeline.withdrawalCompleteDate}
          </span>
        </div>

        <div className="bg-surface-elevated border border-outline rounded p-2.5 flex flex-col gap-0.5">
          <span className="font-mono text-[10px] uppercase text-on-surface-variant">
            3. Book e-PHT (5d Prior)
          </span>
          <span className="font-mono text-mono-md text-on-ochre-soft font-semibold tabular-nums">
            {timeline.earliestEphtBookingDate}
          </span>
        </div>

        <div
          className={`rounded p-2.5 flex flex-col gap-0.5 border ${
            audit.verdictStatus === "Export Ready"
              ? "bg-sage-soft border-sage/60"
              : "bg-surface-elevated border-ochre/50"
          }`}
        >
          <span
            className={`font-mono text-[10px] uppercase ${
              audit.verdictStatus === "Export Ready" ? "text-on-sage-soft" : "text-on-surface-variant"
            }`}
          >
            {audit.verdictStatus === "Blocked"
              ? "4. Earliest Sample / Harvest (+ Fresh e-PHT)"
              : audit.verdictStatus === "Partially Eligible"
                ? timeline.activeTreatmentWithdrawalHold
                  ? "4. Withdrawal End (+ Passing Retest)"
                  : "4. Post-Hold Target (+ Passing Retest)"
                : "4. Earliest Safe Harvest"}
          </span>
          <span
            className={`font-mono text-mono-md font-semibold tabular-nums ${
              audit.verdictStatus === "Export Ready" ? "text-on-sage-soft" : "text-on-ochre-soft"
            }`}
          >
            {timeline.earliestSafeHarvestDate}
          </span>
          {audit.verdictStatus !== "Export Ready" && (
            <span className="font-body text-[10px] text-on-surface-variant">
              Clearance requires a passing post-withdrawal retest
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
