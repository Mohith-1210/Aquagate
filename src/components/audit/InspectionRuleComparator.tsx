"use client";

import React from "react";
import rules from "@/data/regulatory-rules.json";
import type { AuditRunResult } from "@/types/audit";

interface ComparatorTileSpec {
  label: string;
  readyAtDoc: number;
  outcome: "ok" | "delay" | "flag";
}

function hasVerifiedEphtDates(ext: AuditRunResult["extracted"] | undefined): boolean {
  if (!ext) return false;
  return (
    ext.ephtIssueDateVerified !== false &&
    ext.harvestDateVerified !== false &&
    Boolean(ext.ephtIssueDate?.trim()) &&
    ext.ePhtAgeDays >= 0
  );
}

function hasAnyMrlStatus(markets: AuditRunResult["markets"], targetStatus: "Fail" | "Delay"): boolean {
  return markets.some(
    (m) => m.status === targetStatus && m.thresholdBar?.unit !== "days" && m.thresholdBar?.unit !== "conflict"
  );
}

function resolveMrlOutcome(
  mList: AuditRunResult["markets"],
  anyPanelUnavailable: boolean
): ComparatorTileSpec["outcome"] {
  if (anyPanelUnavailable || hasAnyMrlStatus(mList, "Fail")) return "flag";
  return hasAnyMrlStatus(mList, "Delay") ? "delay" : "ok";
}

function isEphtWindowFailed(ext: AuditRunResult["extracted"] | undefined): boolean {
  if (!ext) return false;
  if (!hasVerifiedEphtDates(ext)) return true;
  return ext.ePhtAgeDays > rules.mpedaShaphari.ePhtMaxValidityDays;
}

function deriveRuleOutcomeState(auditResult: AuditRunResult | null) {
  const ext = auditResult?.extracted;
  const mList = auditResult?.markets ?? [];
  const anyPanelUnavailable = mList.some(
    (m) => m.thresholdBar?.unavailable || m.thresholdBar?.unit === "conflict"
  );
  const hasBannedLab = Boolean(
    ext?.labAnalytesUgKg.some((a) => a.key !== "oxytetracycline" && a.measuredUgKg > 0)
  );
  const integrityDetected = Boolean(auditResult?.integrityAlert?.detected);

  const tiles: ComparatorTileSpec[] = [
    {
      label: "India CAA 75-Ban",
      readyAtDoc: 3,
      outcome: hasBannedLab || anyPanelUnavailable ? "flag" : "ok",
    },
    {
      label: `MPEDA e-PHT ≤ ${rules.mpedaShaphari.ePhtMaxValidityDays}d`,
      readyAtDoc: 3,
      outcome: isEphtWindowFailed(ext) ? "flag" : "ok",
    },
    { label: "Cross-Doc Integrity", readyAtDoc: 4, outcome: integrityDetected ? "flag" : "ok" },
    {
      label: "USA / EU / JP / CN MRLs",
      readyAtDoc: 4,
      outcome: resolveMrlOutcome(mList, anyPanelUnavailable),
    },
  ];
  return { tiles, anyPanelUnavailable };
}

function getTileClasses(checked: boolean, outcome: ComparatorTileSpec["outcome"]): string {
  if (!checked) return "bg-surface border-outline text-on-surface-variant";
  if (outcome === "flag") return "bg-crimson-soft border-crimson/55 text-on-crimson-soft font-semibold";
  if (outcome === "delay") return "bg-ochre-soft border-ochre/65 text-on-ochre-soft font-semibold";
  return "bg-sage-soft border-sage/55 text-on-sage-soft font-semibold";
}

function formatTileStatusText(
  checked: boolean,
  outcome: ComparatorTileSpec["outcome"],
  label: string,
  anyPanelUnavailable: boolean
): string {
  if (!checked) return "…";
  if (outcome === "flag") return anyPanelUnavailable && label.includes("MRL") ? "HOLD" : "FLAG";
  return outcome === "delay" ? "DELAY" : "OK";
}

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
  const { tiles, anyPanelUnavailable } = deriveRuleOutcomeState(auditResult);

  return (
    <div className="pt-3 border-t border-outline flex flex-col gap-2 shrink-0">
      <span className="font-mono text-[10px] uppercase tracking-wider text-on-surface-variant">
        Deterministic Rule Comparator (v{rules.schemaVersion})
      </span>
      <div className="grid grid-cols-2 gap-2">
        {tiles.map((rule) => {
          const docReady =
            activeDocIndex > rule.readyAtDoc ||
            (activeDocIndex === rule.readyAtDoc && subPhase === "highlighting") ||
            isFinished;
          const checked = Boolean(auditResult) && docReady;
          return (
            <div
              key={rule.label}
              className={`rounded border px-2.5 py-1.5 flex items-center justify-between gap-1.5 font-mono text-[10px] ${getTileClasses(checked, rule.outcome)}`}
            >
              <span className="truncate">{rule.label}</span>
              <span>{formatTileStatusText(checked, rule.outcome, rule.label, anyPanelUnavailable)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
