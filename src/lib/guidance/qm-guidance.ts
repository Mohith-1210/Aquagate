/** @module guidance — Quality Manager plain-English findings, export destination routing, and inspection highlight builders. */
import { buildQmDestinationAndSteps } from "@/lib/guidance/qm-destination-builder";
import { buildQmFindingsContext } from "@/lib/guidance/qm-findings-builder";
import {
  formatDateHuman,
  formatTonnageMt,
  hasVerifiedEphtIssueDate,
  isLegacyEphtProvenanceUnknown,
  summarizeTraceabilityCoverage,
  type QualityManagerBrief,
} from "@/lib/guidance/qm-formatters";
import type { AuditRunResult } from "@/types/audit";

export {
  formatDateHuman,
  formatTonnageMt,
  hasVerifiedEphtIssueDate,
  isLegacyEphtProvenanceUnknown,
  summarizeTraceabilityCoverage,
  type QualityManagerBrief,
};

/**
 * Generates plain-English Quality Manager findings, destination routing, and operational
 * next steps shared identically between the /audit UI and the downloadable jsPDF report.
 */
export function buildQualityManagerBrief(audit: AuditRunResult): QualityManagerBrief {
  const ctx = buildQmFindingsContext(audit);
  const { destination, nextSteps } = buildQmDestinationAndSteps(audit, ctx);
  return {
    findings: ctx.findings,
    destination,
    nextSteps,
  };
}
