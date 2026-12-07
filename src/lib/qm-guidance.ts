import { buildQmDestinationAndSteps } from "@/lib/qm-destination-builder";
import { buildQmFindingsContext } from "@/lib/qm-findings-builder";
import {
  formatDateHuman,
  formatTonnageMt,
  hasVerifiedEphtIssueDate,
  isLegacyEphtProvenanceUnknown,
  type QualityManagerBrief,
} from "@/lib/qm-formatters";
import type { AuditRunResult } from "@/types/audit";

export { formatDateHuman, formatTonnageMt, hasVerifiedEphtIssueDate, isLegacyEphtProvenanceUnknown };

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
