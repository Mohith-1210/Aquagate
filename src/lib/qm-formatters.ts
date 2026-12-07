import type { AuditRunResult } from "@/types/audit";

export interface QmFindingItem {
  title: string;
  detail: string;
  severity: "critical" | "warning" | "ok";
}

export interface QmDestinationGuidance {
  caseType: "cleared_all" | "partial_split" | "hold_recertify" | "blocked_permanent";
  headline: string;
  eligibleMarketsLabel: string;
  blockedMarketsLabel: string;
  explanation: string;
}

export interface QualityManagerBrief {
  findings: QmFindingItem[];
  destination: QmDestinationGuidance;
  nextSteps: string[];
}

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/** Formats YYYY-MM-DD cleanly into `12 Nov 2026` while leaving unparsed strings intact. */
export function formatDateHuman(isoDate: string | undefined | null): string {
  if (!isoDate) return "N/A";
  const m = isoDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m || !m[1] || !m[2] || !m[3]) return isoDate.trim();
  const monIdx = Number(m[2]) - 1;
  if (monIdx < 0 || monIdx >= SHORT_MONTHS.length) return isoDate.trim();
  const mon = SHORT_MONTHS.at(monIdx);
  if (!mon) return isoDate.trim();
  return `${m[3]} ${mon} ${m[1]}`;
}

/** Formats tonnage preserving exact fractional MT decimals (`4.857 MT`), `.0` integers (`4.0 MT`), or `Unverified`. */
export function formatTonnageMt(tonnageMt: number, verified?: boolean): string {
  if (verified !== true || !Number.isFinite(tonnageMt) || tonnageMt <= 0) return "Unverified";
  return Number.isInteger(tonnageMt) ? `${tonnageMt.toFixed(1)} MT` : `${tonnageMt} MT`;
}

/** Detects legacy stored audits saved before `ephtIssueDateVerified` provenance tracking existed. */
export function isLegacyEphtProvenanceUnknown(audit: AuditRunResult): boolean {
  return (
    audit.extracted.harvestDateVerified !== false &&
    audit.extracted.ephtIssueDateVerified === undefined &&
    Boolean(audit.extracted.ephtIssueDate?.trim() || audit.extracted.ePhtAgeDays >= 0)
  );
}

/** Shared single-source-of-truth policy for MPEDA e-PHT issue-date verification (unknown provenance cannot pass). */
export function hasVerifiedEphtIssueDate(audit: AuditRunResult): boolean {
  return (
    audit.extracted.harvestDateVerified !== false &&
    audit.extracted.ephtIssueDateVerified === true &&
    Boolean(audit.extracted.ephtIssueDate?.trim() || audit.extracted.ePhtAgeDays >= 0)
  );
}

/** Shared lab-analyte lookup helper for Quality Manager findings & routing builders. */
export function getLabAnalyteValue(audit: AuditRunResult, key: string): number {
  const hit = audit.extracted.labAnalytesUgKg.find((a) => a.key === key);
  if (hit) return hit.measuredUgKg;
  if (key === "nitrofurans")
    return audit.extracted.labAnalytesUgKg.find((a) => a.key === "aoz")?.measuredUgKg ?? 0;
  return 0;
}
