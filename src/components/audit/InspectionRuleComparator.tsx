"use client";

import React from "react";
import rules from "@/data/regulatory-rules.json";
import type { AuditRunResult } from "@/types/audit";

/** Compact 4-tile live rule status readout inside the inspection theater right panel. */
export function InspectionRuleComparator({
  auditResult,
  activeDocIndex,
  subPhase,
  isFinished,
}: {
  auditResult: AuditRunResult | null;
  activeDocIndex: number;
  subPhase: "reading" | "locating" | "highlighting";
  isFinished: boolean;
}) {
  const ext = auditResult?.extracted;
  const mList = auditResult?.markets ?? [];
  const anyPanelUnavailable = mList.some(
    (m) => m.thresholdBar?.unavailable || m.thresholdBar?.unit === "conflict"
  );
  const anyMrlFail = mList.some(
    (m) =>
      m.status === "Fail" &&
      m.thresholdBar?.unit !== "days" &&
      m.thresholdBar?.unit !== "conflict"
  );
  const anyMrlDelay = mList.some(
    (m) =>
      m.status === "Delay" &&
      m.thresholdBar?.unit !== "days" &&
      m.thresholdBar?.unit !== "conflict"
  );

  const datesVerified = Boolean(
    ext &&
      ext.ephtIssueDateVerified !== false &&
      ext.harvestDateVerified !== false &&
      Boolean(ext.ephtIssueDate?.trim()) &&
      ext.ePhtAgeDays >= 0
  );
  const ephtFailed = Boolean(
    ext && (!datesVerified || ext.ePhtAgeDays > rules.mpedaShaphari.ePhtMaxValidityDays)
  );

  const tiles: Array<{ label: string; readyAtDoc: number; outcome: "ok" | "delay" | "flag" }> = [
    {
      label: "India CAA 75-Ban",
      readyAtDoc: 3,
      outcome:
        ext?.labAnalytesUgKg.some((a) => a.key !== "oxytetracycline" && a.measuredUgKg > 0) ||
        anyPanelUnavailable
          ? "flag"
          : "ok",
    },
    {
      label: `MPEDA e-PHT ≤ ${rules.mpedaShaphari.ePhtMaxValidityDays}d`,
      readyAtDoc: 3,
      outcome: ephtFailed ? "flag" : "ok",
    },
    {
      label: "Cross-Doc Integrity",
      readyAtDoc: 4,
      outcome: auditResult?.integrityAlert?.detected ? "flag" : "ok",
    },
    {
      label: "USA / EU / JP / CN MRLs",
      readyAtDoc: 4,
      outcome: anyMrlFail || anyPanelUnavailable ? "flag" : anyMrlDelay ? "delay" : "ok",
    },
  ];

  return (
    <div className="pt-3 border-t border-outline flex flex-col gap-2 shrink-0">
      <span className="font-mono text-[10px] uppercase tracking-wider text-on-surface-variant">
        Deterministic Rule Comparator (v{rules.schemaVersion})
      </span>
      <div className="grid grid-cols-2 gap-2">
        {tiles.map((rule) => {
          const checked =
            Boolean(auditResult) &&
            (activeDocIndex > rule.readyAtDoc ||
              (activeDocIndex === rule.readyAtDoc && subPhase === "highlighting") ||
              isFinished);

          return (
            <div
              key={rule.label}
              className={`rounded border px-2.5 py-1.5 flex items-center justify-between gap-1.5 font-mono text-[10px] ${
                !checked
                  ? "bg-surface border-outline text-on-surface-variant"
                  : rule.outcome === "flag"
                    ? "bg-crimson-soft border-crimson/55 text-on-crimson-soft font-semibold"
                    : rule.outcome === "delay"
                      ? "bg-ochre-soft border-ochre/65 text-on-ochre-soft font-semibold"
                      : "bg-sage-soft border-sage/55 text-on-sage-soft font-semibold"
              }`}
            >
              <span className="truncate">{rule.label}</span>
              <span>
                {!checked
                  ? "…"
                  : rule.outcome === "flag"
                    ? anyPanelUnavailable && rule.label.includes("MRL")
                      ? "HOLD"
                      : "FLAG"
                    : rule.outcome === "delay"
                      ? "DELAY"
                      : "OK"}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
