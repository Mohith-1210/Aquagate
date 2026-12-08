import { CAA_BANNED_NAME_RX } from "@/lib/compliance/caa-ban-registry";
import { addDaysIso, diffCalendarDays } from "@/lib/extraction/date-utils";
import {
  formatDateHuman,
  hasVerifiedEphtIssueDate,
  isLegacyEphtProvenanceUnknown,
  summarizeTraceabilityCoverage,
  type QmFindingItem,
} from "@/lib/guidance/qm-formatters";
import type { AuditRunResult, ExtractedInputUsage, SafeHarvestTimeline } from "@/types/audit";

/** Evaluated Doc 03 treatment withdrawal completion and chronology state for QM guidance. */
export interface WithdrawalEvaluationState {
  matchedTimelineInput: ExtractedInputUsage | undefined;
  permittedInputs: ExtractedInputUsage[];
  appDateVerified: boolean;
  wdVerified: boolean;
  documentedWdDays: number;
  chronologyConflictInputs: ExtractedInputUsage[];
  integrityHasTreatmentConflict: boolean;
  hasTreatmentChronologyConflict: boolean;
  hasVerifiedDocWithdrawal: boolean;
  hasInferredTimelineEstimate: boolean;
  hasUnverifiedHarvestWithTreatment: boolean;
}

/** Evaluated Doc 04 e-PHT issue/post-withdrawal sampling provenance flags for QM guidance. */
export interface EphtPostWdState {
  ephtAge: number;
  ephtIssueVerified: boolean;
  legacyEphtUnknown: boolean;
  issueText: string;
  harvestText: string;
  hasUnverifiedWdHold: boolean;
  hasPostWithdrawalSampleHold: boolean;
  postWdCompleteText: string;
}

function findMatchedTimelineInput(audit: AuditRunResult): ExtractedInputUsage | undefined {
  const timeline = audit.safeHarvestTimeline;
  if (!timeline) return undefined;
  const targetName = timeline.drugName.toLowerCase();
  const inputs = audit.extracted.inputsUsed;

  const exact = inputs.find(
    (inp) =>
      inp.name.toLowerCase() === targetName &&
      inp.applicationDate === timeline.drugAppliedDate &&
      inp.withdrawalDays === timeline.withdrawalDays &&
      (!timeline.dosage || inp.dosage === timeline.dosage)
  );
  if (exact) return exact;

  const byDate = inputs
    .filter(
      (inp) => inp.name.toLowerCase() === targetName && inp.applicationDate === timeline.drugAppliedDate
    )
    .sort((a, b) => (b.withdrawalDays ?? 0) - (a.withdrawalDays ?? 0))[0];
  return byDate ?? inputs.find((inp) => inp.name.toLowerCase() === targetName);
}

function isTimelineInputAppVerified(
  audit: AuditRunResult,
  matched: ExtractedInputUsage | undefined
): boolean {
  if (!matched) return false;
  const flag = audit.safeHarvestTimeline?.drugAppliedDateVerified ?? matched.applicationDateVerified;
  return flag === true && Boolean(matched.applicationDate?.trim());
}

function isTimelineInputWdVerified(audit: AuditRunResult, matched: ExtractedInputUsage | undefined): boolean {
  if (!matched) return false;
  const flag = audit.safeHarvestTimeline?.withdrawalDaysVerified ?? matched.withdrawalDaysVerified;
  return flag !== false && Boolean(matched.withdrawalDays && matched.withdrawalDays < 999);
}

function computeDocumentedWdDays(audit: AuditRunResult, matched: ExtractedInputUsage | undefined): number {
  const matchedWd = matched?.withdrawalDays;
  if (matchedWd && matchedWd < 999) return matchedWd;
  return audit.safeHarvestTimeline?.withdrawalDays ?? 0;
}

function findChronologyConflictInputs(
  audit: AuditRunResult,
  harvestDateVerified: boolean
): ExtractedInputUsage[] {
  if (!harvestDateVerified) return [];
  return audit.extracted.inputsUsed.filter(
    (inp) =>
      inp.applicationDateVerified !== false &&
      Boolean(inp.applicationDate?.trim()) &&
      diffCalendarDays(audit.extracted.harvestDate, inp.applicationDate) < 0
  );
}

function computeTimelineFlags(params: {
  timelineRequired: boolean;
  matchedTimelineInput: ExtractedInputUsage | undefined;
  harvestDateVerified: boolean;
  appDateVerified: boolean;
  wdVerified: boolean;
  documentedElapsedDays: number;
  documentedWdDays: number;
  permittedCount: number;
}) {
  const hasMatched = Boolean(params.matchedTimelineInput);
  const hasVerifiedDocWithdrawal = [
    params.timelineRequired,
    hasMatched,
    params.harvestDateVerified,
    params.appDateVerified,
    params.wdVerified,
    params.documentedElapsedDays >= 0,
    params.documentedWdDays > 0,
    params.documentedElapsedDays < params.documentedWdDays,
  ].every(Boolean);
  const hasInferredTimelineEstimate =
    params.timelineRequired && hasMatched && (!params.appDateVerified || !params.wdVerified);
  const hasUnverifiedHarvestWithTreatment =
    !params.harvestDateVerified && (params.permittedCount > 0 || params.timelineRequired);
  return { hasVerifiedDocWithdrawal, hasInferredTimelineEstimate, hasUnverifiedHarvestWithTreatment };
}

/** Computes withdrawal timeline completeness and chronology conflicts from Doc 03 & Doc 05. */
export function evaluateWithdrawalState(
  audit: AuditRunResult,
  harvestDateVerified: boolean
): WithdrawalEvaluationState {
  const matchedTimelineInput = findMatchedTimelineInput(audit);
  const permittedInputs = audit.extracted.inputsUsed.filter((inp) => !CAA_BANNED_NAME_RX.test(inp.name));
  const appDateVerified = isTimelineInputAppVerified(audit, matchedTimelineInput);
  const wdVerified = isTimelineInputWdVerified(audit, matchedTimelineInput);
  const documentedWdDays = computeDocumentedWdDays(audit, matchedTimelineInput);
  const appDate = matchedTimelineInput?.applicationDate;
  const documentedElapsedDays =
    harvestDateVerified && appDateVerified && appDate
      ? diffCalendarDays(audit.extracted.harvestDate, appDate)
      : 0;

  const chronologyConflictInputs = findChronologyConflictInputs(audit, harvestDateVerified);
  const integrityHasTreatmentConflict = (audit.integrityAlert?.conflicts ?? []).some((c) =>
    c.field.toLowerCase().includes("treatment chronology")
  );
  const outcomeFlags = computeTimelineFlags({
    timelineRequired: Boolean(audit.safeHarvestTimeline?.required),
    matchedTimelineInput,
    harvestDateVerified,
    appDateVerified,
    wdVerified,
    documentedElapsedDays,
    documentedWdDays,
    permittedCount: permittedInputs.length,
  });

  return {
    matchedTimelineInput,
    permittedInputs,
    appDateVerified,
    wdVerified,
    documentedWdDays,
    chronologyConflictInputs,
    integrityHasTreatmentConflict,
    hasTreatmentChronologyConflict: chronologyConflictInputs.length > 0 || integrityHasTreatmentConflict,
    ...outcomeFlags,
  };
}

function buildInferredTimelineFinding(
  timeline: SafeHarvestTimeline,
  ws: WithdrawalEvaluationState
): QmFindingItem {
  const missingParts = [
    !ws.appDateVerified ? "application date" : null,
    !ws.wdVerified ? "withdrawal period" : null,
  ]
    .filter(Boolean)
    .join(" and ");
  const missingTag =
    !ws.appDateVerified && !ws.wdVerified
      ? "Confirm Doc 03 Dates/WD"
      : !ws.appDateVerified
        ? "Confirm Doc 03 Application Date"
        : "Confirm Doc 03 Withdrawal Period";
  const wdBasisPhrase =
    !ws.appDateVerified && ws.wdVerified
      ? `${timeline.withdrawalDays}-day Doc 03 withdrawal period from estimated application baseline`
      : `${timeline.withdrawalDays}-day default withdrawal`;
  return {
    title: `Estimated Withdrawal Hold (${timeline.drugName} · ${missingTag})`,
    detail: `Doc 03 references ${timeline.drugName}, but the exact ${missingParts} could not be extracted. Using conservative estimate (${wdBasisPhrase}, hold ${timeline.daysShort} days until ${formatDateHuman(timeline.earliestSafeHarvestDate)}) — confirm missing Doc 03 values before clearing harvest.`,
    severity: "warning",
  };
}

function buildMatchedPostWdFinding(
  audit: AuditRunResult,
  timeline: SafeHarvestTimeline,
  documentedWdDays: number
): QmFindingItem {
  const matched = findMatchedTimelineInput(audit);
  const appText =
    matched?.applicationDateVerified === true && matched.applicationDate
      ? ` logged on ${formatDateHuman(matched.applicationDate)}`
      : " (application date unverified)";
  return {
    title: `Post-Withdrawal Residue Clearance Hold (${timeline.drugName} · Docs 03 & 04)`,
    detail: `Doc 03 treatment${appText} completed its ${documentedWdDays}-day nominal withdrawal before ${formatDateHuman(audit.extracted.harvestDate)}, but Doc 04 residues still require a ${timeline.daysShort}-day hold until ${formatDateHuman(timeline.earliestSafeHarvestDate)} before re-testing.`,
    severity: "warning",
  };
}

function buildUnverifiedHarvestFinding(audit: AuditRunResult, ws: WithdrawalEvaluationState): QmFindingItem {
  const sampleInp = ws.matchedTimelineInput ?? ws.permittedInputs[0];
  const hasVerifiedDate = sampleInp?.applicationDateVerified === true && Boolean(sampleInp.applicationDate);
  const appPhrase =
    hasVerifiedDate && sampleInp
      ? ` on ${formatDateHuman(sampleInp.applicationDate)}`
      : " (application date unverified)";
  const drugLabel = sampleInp?.name ?? audit.safeHarvestTimeline?.drugName ?? "Medication";
  return {
    title: `Withdrawal Clearance Pending Harvest Date Verification (${drugLabel} · Doc 03 vs Doc 05)`,
    detail: `Doc 03 logs ${sampleInp?.name ?? "medication"}${appPhrase}, but Doc 05 has no verified planned harvest date. Elapsed withdrawal days cannot be confirmed against an assumed audit date.`,
    severity: "warning",
  };
}

/** Appends plain-English withdrawal or chronology findings onto the Quality Manager brief. */
export function appendWithdrawalFindings(
  audit: AuditRunResult,
  ws: WithdrawalEvaluationState,
  findings: QmFindingItem[]
): void {
  if (!ws.integrityHasTreatmentConflict) {
    for (const conflictInp of ws.chronologyConflictInputs) {
      const daysAfter = Math.abs(diffCalendarDays(audit.extracted.harvestDate, conflictInp.applicationDate));
      findings.push({
        title: `Treatment Date Chronology Conflict (${conflictInp.name} · Doc 03 vs Doc 05)`,
        detail: `Doc 03 treatment logged on ${formatDateHuman(conflictInp.applicationDate)} follows planned harvest (${formatDateHuman(audit.extracted.harvestDate)}) by ${daysAfter} days. Re-verify treatment and harvest logs before packing.`,
        severity: "critical",
      });
    }
  }

  if (ws.hasUnverifiedHarvestWithTreatment) {
    findings.push(buildUnverifiedHarvestFinding(audit, ws));
    return;
  }

  const timeline = audit.safeHarvestTimeline;
  if (ws.hasTreatmentChronologyConflict || !timeline?.required) return;

  if (ws.hasVerifiedDocWithdrawal) {
    findings.push({
      title: `Withdrawal Window Incomplete (${timeline.drugName} · Doc 03 Input Log)`,
      detail: `Applied ${formatDateHuman(timeline.drugAppliedDate)} with a ${timeline.withdrawalDays}-day statutory withdrawal completing ${formatDateHuman(timeline.withdrawalCompleteDate)}; planned harvest (${formatDateHuman(timeline.plannedHarvestDate)}) is ${timeline.daysShort} days early.`,
      severity: "warning",
    });
  } else if (ws.hasInferredTimelineEstimate && ws.matchedTimelineInput) {
    findings.push(buildInferredTimelineFinding(timeline, ws));
  } else if (ws.matchedTimelineInput) {
    findings.push(buildMatchedPostWdFinding(audit, timeline, ws.documentedWdDays));
  } else {
    findings.push({
      title: `Residue-Based Withdrawal Hold Estimate (${timeline.drugName} · Doc 04 Lab Report)`,
      detail: `No matching ${timeline.drugName} treatment row was extracted from Doc 03; based on Doc 04 residue levels, a conservative ${timeline.daysShort}-day harvest hold until ${formatDateHuman(timeline.earliestSafeHarvestDate)} is estimated before re-testing.`,
      severity: "warning",
    });
  }
}

/** Evaluates Doc 04 e-PHT validity, sampling provenance, and post-withdrawal sample timing flags. */
export function evaluateEphtAndPostWdState(
  audit: AuditRunResult,
  permittedInputs: ExtractedInputUsage[]
): EphtPostWdState {
  const headerAndSummary = `${audit.header ?? ""} ${audit.summary ?? ""}`;
  const postMatch = headerAndSummary.match(
    /(?:withdrawal completion|post-|on or after)\s*\(?(\d{4}-\d{2}-\d{2})\)?/i
  );
  const hasUnverifiedWdHold =
    audit.verdictStatus === "Blocked" &&
    /unverified doc 03 withdrawal period|confirm doc 03 wd|omits a verified label withdrawal period/i.test(
      headerAndSummary
    );
  const hasPostWithdrawalSampleHold =
    audit.verdictStatus === "Blocked" &&
    !hasUnverifiedWdHold &&
    /post-withdrawal sample|sample predates|lacks a verified sample collection date/i.test(headerAndSummary);

  const postWdCompleteIso =
    postMatch?.[1] ??
    permittedInputs
      .filter((i) => i.applicationDateVerified === true && Boolean(i.applicationDate?.trim()))
      .map((i) =>
        addDaysIso(i.applicationDate, i.withdrawalDays && i.withdrawalDays < 999 ? i.withdrawalDays : 14)
      )
      .sort()
      .at(-1) ??
    "";

  return {
    ephtAge: audit.extracted.ePhtAgeDays,
    ephtIssueVerified: hasVerifiedEphtIssueDate(audit),
    legacyEphtUnknown: isLegacyEphtProvenanceUnknown(audit),
    issueText: formatDateHuman(audit.extracted.ephtIssueDate),
    harvestText: formatDateHuman(audit.extracted.harvestDate),
    hasUnverifiedWdHold,
    hasPostWithdrawalSampleHold,
    postWdCompleteText: postWdCompleteIso ? formatDateHuman(postWdCompleteIso) : "withdrawal completion",
  };
}

function buildUnverifiedEphtFinding(
  audit: AuditRunResult,
  epht: EphtPostWdState,
  harvestDateVerified: boolean
): QmFindingItem {
  if (!harvestDateVerified && Boolean(audit.extracted.ephtIssueDate?.trim())) {
    return {
      title: "Planned Harvest Date Missing — e-PHT Window Unverifiable (Doc 05 vs Doc 04)",
      detail: `Doc 04 prints MPEDA e-PHT issue date ${epht.issueText}, but Doc 05 omits the planned harvest date — MPEDA's 20-day validity window cannot be confirmed.`,
      severity: "critical",
    };
  }
  if (!harvestDateVerified) {
    return {
      title: "Planned Harvest & e-PHT Issue Dates Unverified (Docs 04 & 05)",
      detail:
        "Neither a verified Doc 05 planned harvest date nor a verified Doc 04 e-PHT issue date was extracted — MPEDA's mandatory 20-day validity window cannot be confirmed.",
      severity: "critical",
    };
  }
  return {
    title: "MPEDA e-PHT Issue Date Unverified",
    detail: audit.extracted.ephtSampleDate?.trim()
      ? `Doc 04 records a sample collection date (${formatDateHuman(audit.extracted.ephtSampleDate)}), but lacks a verified certificate issue date — a sample collection date alone cannot establish MPEDA's mandatory 20-day validity window.`
      : "No verified certificate issue date provenance is present on Doc 04 — MPEDA's mandatory 20-day validity window cannot be confirmed (and any sample date alone cannot establish certificate validity).",
    severity: "critical",
  };
}

function buildEphtFinding(
  audit: AuditRunResult,
  epht: EphtPostWdState,
  harvestDateVerified: boolean
): QmFindingItem {
  if (!epht.ephtIssueVerified && !epht.legacyEphtUnknown) {
    return buildUnverifiedEphtFinding(audit, epht, harvestDateVerified);
  }
  if (epht.ephtAge > 20) {
    return {
      title: "Expired Pre-Harvest Certificate (Doc 04 vs Doc 05)",
      detail: `MPEDA e-PHT was issued ${epht.issueText} — ${epht.ephtAge} days before planned harvest (${epht.harvestText}), exceeding MPEDA's mandatory 20-day validity limit by ${epht.ephtAge - 20} days.`,
      severity: "critical",
    };
  }
  if (epht.ephtAge < 0) {
    return {
      title: "Certificate Date Chronology Conflict (Doc 04 vs Doc 05)",
      detail: `Planned harvest (${epht.harvestText}) precedes the MPEDA e-PHT issue date (${epht.issueText}). Re-verify sampling and harvest logs.`,
      severity: "critical",
    };
  }
  if (epht.legacyEphtUnknown) {
    return {
      title: "Legacy Record — MPEDA e-PHT Provenance Unconfirmed",
      detail: `Stored certificate issue date (${epht.issueText}, ${epht.ephtAge} days before planned harvest ${epht.harvestText}) predates strict provenance flags. Re-run the dossier in AquaGate to verify the Doc 04 date directly.`,
      severity: "warning",
    };
  }
  return {
    title: "MPEDA e-PHT Certificate Valid (Doc 04 vs Doc 05)",
    detail: `Issued ${epht.issueText} for planned harvest ${epht.harvestText} (${epht.ephtAge} days — within MPEDA's mandatory 20-day validity window).`,
    severity: "ok",
  };
}

function buildTraceabilitySummaryFinding(audit: AuditRunResult): QmFindingItem {
  const { totalDocs, farmDocs, pondDocs, speciesDocs, lotDocs, allCovered } =
    summarizeTraceabilityCoverage(audit);
  return {
    title: allCovered
      ? "Traceability Verified (Docs 01–05)"
      : "Traceability Clean Across Available Document Claims",
    detail: allCovered
      ? `Farm ID (${audit.farmId}), Pond (${audit.extracted.pondNumber}), Species (${audit.extracted.species}), and Lot ID (${audit.lotId}) match across all ${totalDocs} submitted records.`
      : `No conflicts detected among available claims (Farm ID ${audit.farmId} in ${farmDocs}/${totalDocs} records, Pond ${audit.extracted.pondNumber} in ${pondDocs}/${totalDocs}, Species ${audit.extracted.species} in ${speciesDocs}/${totalDocs}, Lot ${audit.lotId} in ${lotDocs}/${totalDocs}).`,
    severity: allCovered ? "ok" : "warning",
  };
}

/** Appends e-PHT certificate validity, post-withdrawal verification, and cross-document traceability findings. */
export function appendEphtAndTraceabilityFindings(
  audit: AuditRunResult,
  epht: EphtPostWdState,
  harvestDateVerified: boolean,
  findings: QmFindingItem[]
): boolean {
  findings.push(buildEphtFinding(audit, epht, harvestDateVerified));

  if (epht.hasUnverifiedWdHold) {
    findings.push({
      title: "Verified Doc 03 Withdrawal Period Missing",
      detail:
        "Doc 03 logs antimicrobial usage without an explicitly printed label withdrawal period. Estimated default withdrawal windows cannot clear treated lots — confirm the documented label withdrawal period in Doc 03.",
      severity: "critical",
    });
  } else if (epht.hasPostWithdrawalSampleHold) {
    findings.push({
      title: "Post-Withdrawal Sample Collection Verification Required (Doc 04 vs Doc 03)",
      detail: `Antimicrobial withdrawal completed on ${epht.postWdCompleteText}, but Doc 04 either records a sample date prior to completion or omits a verified Sample Collection Date confirming testing on or after ${epht.postWdCompleteText}.`,
      severity: "critical",
    });
  }

  const conflicts = audit.integrityAlert?.conflicts ?? [];
  if (audit.integrityAlert?.detected && conflicts.length > 0) {
    for (const conflict of conflicts) {
      findings.push({
        title: `Traceability Mismatch Detected (${conflict.field})`,
        detail: `${conflict.details} [${conflict.conflictingFiles.join(" · ")}]`,
        severity: "critical",
      });
    }
    return false;
  }

  const summaryFinding = buildTraceabilitySummaryFinding(audit);
  findings.push(summaryFinding);
  return summaryFinding.severity === "ok";
}
