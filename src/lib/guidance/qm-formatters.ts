import type { AuditRunResult } from "@/types/audit";

/** Single structured Quality Manager finding item rendered in executive brief cards. */
export interface QmFindingItem {
  title: string;
  detail: string;
  severity: "critical" | "warning" | "ok";
}

/** Export routing summary specifying cleared vs. blocked buyer markets for the Quality Manager. */
export interface QmDestinationGuidance {
  caseType: "cleared_all" | "partial_split" | "hold_recertify" | "blocked_permanent";
  headline: string;
  eligibleMarketsLabel: string;
  blockedMarketsLabel: string;
  explanation: string;
}

/** Complete Quality Manager executive brief including findings, market split guidance, and action steps. */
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

/** Summarizes farm/pond/species/lot text-claim coverage counts across uploaded dossier records. */
export function summarizeTraceabilityCoverage(audit: AuditRunResult) {
  const claims = audit.extracted.documentClaims ?? [];
  const totalDocs = audit.files.length;
  const farmDocs = claims.filter((c) => Boolean(c.farmId?.trim()) && c.farmIdFromText === true).length;
  const pondDocs = claims.filter((c) => Boolean(c.pondNumber?.trim()) && c.pondFromText === true).length;
  const speciesDocs = claims.filter((c) => Boolean(c.species?.trim()) && c.speciesFromText === true).length;
  const lotDocs = claims.filter((c) => Boolean(c.lotId?.trim()) && c.lotFromText === true).length;
  const farmCovered = totalDocs > 0 && farmDocs >= totalDocs;
  const pondAndSpeciesCovered = totalDocs > 0 && pondDocs >= totalDocs && speciesDocs >= totalDocs;
  const allCovered = farmCovered && pondAndSpeciesCovered && lotDocs >= totalDocs;
  return {
    totalDocs,
    farmDocs,
    pondDocs,
    speciesDocs,
    lotDocs,
    farmCovered,
    pondAndSpeciesCovered,
    allCovered,
  };
}

/** Canonical internal classification key selecting HOLD — Re-Certification guidance copy. */
export type HoldReasonKey =
  | "panel_only"
  | "combined_panel_and_record"
  | "missing_harvest_with_issue"
  | "unverified_wd"
  | "post_wd_sample"
  | "treatment_chronology"
  | "unverified_harvest_with_treatment"
  | "generic_recertify";

/** Resolves plain-English headline and rationale copy for a classified Quality Manager hold reason. */
export function resolveHoldDestinationCopy(
  reason: HoldReasonKey,
  issueText: string,
  postWdCompleteText: string
): { headline: string; explanation: string } {
  switch (reason) {
    case "panel_only":
      return {
        headline: "Incomplete Residue Panel — Verify Unprinted Target Analytes Before Dispatch",
        explanation:
          "One or more core target analytes (Chloramphenicol, Nitrofurans, Malachite Green, Oxytetracycline) were not explicitly printed in extracted Doc 04 readings, while existing traceability and certificate metadata show no separate defect. Unreported analytes cannot be assumed Non-Detected; hold dispatch until all four core analytes are confirmed by replacing Doc 04 with one complete authoritative accredited MPEDA e-PHT lab report.",
      };
    case "combined_panel_and_record":
      return {
        headline: "On Administrative Hold — Re-Certification & Complete Residue Panel Required",
        explanation:
          "No zero-tolerance CAA banned drug was found in the lot, but export clearance is blocked until missing Doc 04 core residue results (Chloramphenicol, Nitrofurans, Malachite Green, Oxytetracycline) and verified dates / reconciled traceability records are submitted.",
      };
    case "missing_harvest_with_issue":
      return {
        headline: "On Administrative Hold — Planned Harvest Date Missing in Doc 05",
        explanation: `No zero-tolerance CAA banned drug was found, and Doc 04 prints an e-PHT issue date (${issueText}), but Doc 05 omits the Planned Harvest Date. Hold dispatch until an attested Doc 05 harvest date is supplied to verify the 20-day validity window.`,
      };
    case "unverified_wd":
      return {
        headline: "On Hold — Confirm Documented Withdrawal Period in Doc 03",
        explanation:
          "Doc 03 records antimicrobial usage but omits a printed label withdrawal period. Estimated default withdrawal windows cannot authorize export clearance — submit an attested Doc 03 log with the documented withdrawal period before clearing any market.",
      };
    case "post_wd_sample":
      return {
        headline: `On Hold — Verified Post-Withdrawal Sample (${postWdCompleteText}+) Required`,
        explanation: `Antimicrobial withdrawal completed on ${postWdCompleteText}, but Doc 04 either sampled earlier or omits a verified Sample Collection Date confirming testing on or after ${postWdCompleteText}. A certificate issue date alone cannot verify post-withdrawal sampling — hold dispatch until a passing MPEDA e-PHT with Sample Collection Date >= ${postWdCompleteText} is submitted.`,
      };
    case "treatment_chronology":
      return {
        headline: "On Administrative Hold — Treatment Chronology Conflict Requires Verification",
        explanation:
          "Doc 03 logs a treatment date after the planned Doc 05 harvest date, creating a withdrawal chronology conflict. Hold dispatch until treatment dates, harvest schedule, and MPEDA e-PHT records are verified.",
      };
    case "unverified_harvest_with_treatment":
      return {
        headline: "On Administrative Hold — Verify Doc 05 Harvest Date & Withdrawal Window",
        explanation:
          "Doc 03 records medication usage, but Doc 05 omits an explicit planned harvest date. Hold dispatch until the actual planned harvest date and corresponding withdrawal clearance are verified.",
      };
    case "generic_recertify":
      return {
        headline: "On Administrative Hold — Re-Certification Required Before Dispatch",
        explanation:
          "No zero-tolerance CAA banned drug was found in the lot, but export clearance is blocked until an attested MPEDA e-PHT certificate (with verified issue date ≤20 days before harvest) and reconciled traceability documents are submitted.",
      };
  }
}
