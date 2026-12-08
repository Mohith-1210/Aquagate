import rules from "@/data/regulatory-rules.json";
import type { ComplianceEvaluationResult, MarketCode } from "@/lib/compliance/compliance-engine";
import { detectCrossDocConflicts, evaluateEphtMeta, type EphtMeta } from "@/lib/compliance/conflict-detector";
import { computeSafeHarvestSchedule, type SafeHarvestComputation } from "@/lib/compliance/safe-harvest-calc";
import { addDaysIso, diffCalendarDays } from "@/lib/extraction/date-utils";
import type {
  AuditVerdictStatus,
  CanonicalVerdictLabel,
  ExtractedLotData,
  IntegrityConflict,
  IntegrityMismatchAlert,
  SafeHarvestTimeline,
  VerdictTone,
} from "@/types/audit";

export interface IntegrityAndVerdictResult {
  crossDocMismatch: boolean;
  integrityAlert: IntegrityMismatchAlert;
  ephtAgeDays: number;
  ephtExpired: boolean;
  ephtDaysOverdue: number;
  verdict: CanonicalVerdictLabel;
  verdictStatus: AuditVerdictStatus;
  tone: VerdictTone;
  header: string;
  summary: string;
  countriesSummary: string;
  safeHarvestDelayDays: number;
  safeHarvestDate: string | null;
  safeHarvestGuidance: string;
  safeHarvestTimeline?: SafeHarvestTimeline;
  passingMarkets: MarketCode[];
  failingMarkets: MarketCode[];
  preventedLossInrCr: number;
}

interface HoldSignalState {
  incompletePanel: boolean;
  missingHarvestDate: boolean;
  hasExplicitIssueStr: boolean;
  samplePredatesCompletion: boolean;
  sampleDateUnverifiedBeforeClearance: boolean;
  unverifiedWdClearanceBlock: boolean;
  needsPostWithdrawalSample: boolean;
}

function didSamplePredateCompletion(
  completeDate: string | undefined,
  activeWdHold: boolean,
  sampleIso: string,
  issueIso: string
): boolean {
  if (!completeDate || activeWdHold) return false;
  if (sampleIso && sampleIso < completeDate) return true;
  if (issueIso && issueIso < completeDate) return true;
  return Boolean(sampleIso && issueIso && diffCalendarDays(issueIso, sampleIso) < 0);
}

function evaluateHoldSignals(params: {
  extracted: ExtractedLotData;
  compliance: ComplianceEvaluationResult;
  schedule: SafeHarvestComputation;
  epht: EphtMeta;
  passingCount: number;
}): HoldSignalState {
  const { extracted, compliance, schedule, epht, passingCount } = params;
  const missingHarvestDate = extracted.harvestDateVerified === false;
  const hasExplicitIssueStr = Boolean(extracted.ephtIssueDate?.trim());
  const verifiedSampleIso = extracted.ephtSampleDate?.trim() || "";
  const verifiedIssueIso =
    epht.ephtIssueVerified && hasExplicitIssueStr ? extracted.ephtIssueDate.trim() : "";

  const latest = schedule.latestCompletedTreatment;
  const activeWdHold = schedule.activeTreatmentWithdrawalHold;
  const samplePredatesCompletion = didSamplePredateCompletion(
    latest?.completeDate,
    activeWdHold,
    verifiedSampleIso,
    verifiedIssueIso
  );
  const sampleDateUnverifiedBeforeClearance =
    Boolean(latest) && !activeWdHold && passingCount > 0 && !verifiedSampleIso;
  const unverifiedWdClearanceBlock =
    !compliance.caaBannedDetected &&
    !activeWdHold &&
    passingCount > 0 &&
    schedule.permittedInputs.some((i) => i.withdrawalDaysVerified !== true);

  return {
    incompletePanel: !compliance.corePanelComplete,
    missingHarvestDate,
    hasExplicitIssueStr,
    samplePredatesCompletion,
    sampleDateUnverifiedBeforeClearance,
    unverifiedWdClearanceBlock,
    needsPostWithdrawalSample:
      samplePredatesCompletion || sampleDateUnverifiedBeforeClearance || unverifiedWdClearanceBlock,
  };
}

interface VerdictContextBase {
  extracted: ExtractedLotData;
  crossDocMismatch: boolean;
  integrityAlert: IntegrityMismatchAlert;
  epht: EphtMeta;
  passingMarkets: MarketCode[];
  failingMarkets: MarketCode[];
}

function finalizeVerdictResult(
  base: VerdictContextBase,
  fields: Pick<
    IntegrityAndVerdictResult,
    | "verdict"
    | "verdictStatus"
    | "tone"
    | "header"
    | "summary"
    | "countriesSummary"
    | "safeHarvestDelayDays"
    | "safeHarvestDate"
    | "safeHarvestGuidance"
    | "safeHarvestTimeline"
    | "preventedLossInrCr"
  >
): IntegrityAndVerdictResult {
  const { crossDocMismatch, integrityAlert, epht, passingMarkets, failingMarkets } = base;
  return {
    crossDocMismatch,
    integrityAlert,
    ephtAgeDays: epht.ephtAgeDays,
    ephtExpired: epht.isEphtExpired,
    ephtDaysOverdue: epht.ephtDaysOverdue,
    passingMarkets,
    failingMarkets,
    ...fields,
  };
}

function buildBannedVerdictResult(
  base: VerdictContextBase,
  compliance: ComplianceEvaluationResult
): IntegrityAndVerdictResult {
  const { extracted, epht, failingMarkets } = base;
  const primaryBan = compliance.bannedFindings[0];
  const banStr = primaryBan
    ? `${primaryBan.name}${primaryBan.measuredUgKg > 0 ? ` (${primaryBan.measuredUgKg.toFixed(2)} µg/kg)` : ""}`
    : "Prohibited CAA substance";
  const ephtStr = epht.isEphtExpired
    ? `; e-PHT report is also ${epht.ephtAgeDays} days old (${epht.ephtDaysOverdue}d past ${epht.ephtMaxDays}d cap)`
    : "";

  return finalizeVerdictResult(base, {
    verdict: "EXPORT BLOCKED",
    verdictStatus: "Blocked",
    tone: "crimson",
    header: `EXPORT BLOCKED — Zero-Tolerance CAA Ban (${primaryBan?.name ?? "Prohibited Drug"})`,
    summary: `Lot ${extracted.lotId} (${extracted.farmId}) permanently blocked: ${banStr} violates CAA Order (June 3, 2026) and fails ${failingMarkets.join(", ")}${ephtStr}. Do not harvest for export.`,
    countriesSummary: "None (Permanent Export Block)",
    safeHarvestDelayDays: 0,
    safeHarvestDate: null,
    safeHarvestGuidance: "Permanent Export Block — Do Not Harvest for Export",
    safeHarvestTimeline: undefined,
    preventedLossInrCr: rules.economics.avgContainerLossInrCr,
  });
}

function describeEphtMissingReason(hold: HoldSignalState) {
  if (hold.missingHarvestDate && hold.hasExplicitIssueStr) {
    return {
      issueText:
        "Planned harvest date missing or unverified in Doc 05 — MPEDA e-PHT 20-day validity window unverifiable",
      headerSuffix: "(Missing Doc 05 Harvest Date)",
      countriesSummary: "Hold (Harvest Date Missing)",
      guidance: "Provide an attested Doc 05 Harvest Batch Slip with explicit Planned Harvest Date.",
    };
  }
  if (hold.missingHarvestDate) {
    return {
      issueText: "Planned harvest date (Doc 05) and MPEDA e-PHT issue date (Doc 04) missing or unverified",
      headerSuffix: "(Missing Harvest & e-PHT Dates)",
      countriesSummary: "Hold (Dates Unverified)",
      guidance: "Provide verified Planned Harvest Date (Doc 05) and MPEDA e-PHT issue date (Doc 04).",
    };
  }
  return {
    issueText: "MPEDA e-PHT issue date missing or unverified in Doc 04",
    headerSuffix: "(Missing e-PHT Issue Date)",
    countriesSummary: "Hold (Dates Unverified)",
    guidance: "Provide an attested MPEDA e-PHT certificate showing issue date (≤ 20 days prior to harvest).",
  };
}

function collectHoldIssues(params: {
  conflicts: IntegrityConflict[];
  epht: EphtMeta;
  hold: HoldSignalState;
  schedule: SafeHarvestComputation;
}): string[] {
  const { conflicts, epht, hold, schedule } = params;
  const issues: string[] = [];
  if (conflicts[0]) issues.push(conflicts[0].details);
  if (epht.isEphtExpired) {
    issues.push(
      `MPEDA e-PHT report age is ${epht.ephtAgeDays} days (${epht.ephtDaysOverdue}d past mandatory ${epht.ephtMaxDays}-day validity window)`
    );
  } else if (epht.isEphtUnverified) {
    issues.push(describeEphtMissingReason(hold).issueText);
  }
  if (hold.incompletePanel) {
    issues.push("Doc 04 missing explicit readings for one or more required target analytes");
  }
  const latest = schedule.latestCompletedTreatment;
  if ((hold.samplePredatesCompletion || hold.sampleDateUnverifiedBeforeClearance) && latest) {
    issues.push(
      hold.samplePredatesCompletion
        ? `Doc 04 sample predates ${latest.inp.name} withdrawal completion (${latest.completeDate})`
        : `Doc 04 omits verified sample collection date confirming post-${latest.completeDate} withdrawal testing`
    );
  }
  if (hold.unverifiedWdClearanceBlock) {
    issues.push(
      "Doc 03 treatment omits a verified label withdrawal period — cannot clear export from estimated withdrawal defaults"
    );
  }
  return issues;
}

function resolveConflictGuidance(conflicts: IntegrityConflict[]): string {
  const hasIdentity = conflicts.some((c) => /farm|pond|lot|species/i.test(c.field));
  if (conflicts.every((c) => c.field.includes("Sampling Chronology")) && !hasIdentity) {
    return "Correct and re-issue the Doc 04 MPEDA e-PHT lab certificate so Sample Collection Date precedes Certificate Issue Date.";
  }
  return hasIdentity
    ? "Resolve farm/pond/lot discrepancies and obtain corrected attested certificates."
    : "Resolve the date chronology discrepancy across Doc 03 / Doc 04 / Doc 05 and obtain corrected attested certificates.";
}

function resolvePrimaryHoldDescriptor(params: {
  conflicts: IntegrityConflict[];
  epht: EphtMeta;
  hold: HoldSignalState;
  schedule: SafeHarvestComputation;
}): { headerSuffix: string; countriesSummary: string; guidance: string } {
  const { conflicts, epht, hold, schedule } = params;
  if (conflicts.length > 0) {
    return {
      headerSuffix: "(Cross-Document Mismatch)",
      countriesSummary: "Hold (Doc Mismatch)",
      guidance: resolveConflictGuidance(conflicts),
    };
  }
  if (epht.isEphtUnverified) return describeEphtMissingReason(hold);
  if (hold.incompletePanel) {
    return {
      headerSuffix: "(Incomplete Residue Panel)",
      countriesSummary: "Hold (Incomplete Lab Panel)",
      guidance:
        "Upload a complete accredited MPEDA e-PHT lab report with explicit readings for Chloramphenicol, Nitrofurans, Malachite Green, and Oxytetracycline.",
    };
  }
  if (hold.unverifiedWdClearanceBlock) {
    return {
      headerSuffix: "(Unverified Doc 03 Withdrawal Period)",
      countriesSummary: "Hold (Confirm Doc 03 WD)",
      guidance:
        "Confirm and submit an updated Doc 03 Input Log showing the printed label withdrawal period before clearing export.",
    };
  }
  const latest = schedule.latestCompletedTreatment;
  if (hold.needsPostWithdrawalSample && latest) {
    return {
      headerSuffix: "(Post-Withdrawal Sample Required)",
      countriesSummary: "Hold (Post-WD Sample Needed)",
      guidance: `Collect a fresh passing MPEDA e-PHT sample on or after ${latest.inp.name} withdrawal completion (${latest.completeDate}).`,
    };
  }
  const tl = schedule.safeHarvestTimeline;
  return {
    headerSuffix: "(Expired MPEDA e-PHT)",
    countriesSummary: "Hold (Fresh e-PHT Required)",
    guidance:
      tl?.required && tl.activeTreatmentWithdrawalHold
        ? `Complete ${tl.drugName} withdrawal (${tl.withdrawalCompleteDate}) before fresh MPEDA e-PHT sampling (bookable from ${tl.earliestEphtBookingDate}; current report is ${epht.ephtAgeDays}d old).`
        : `Draw a fresh MPEDA e-PHT sample at pond-side (current report is ${epht.ephtAgeDays}d old vs ${epht.ephtMaxDays}d max).`,
  };
}

function buildHoldVerdictResult(
  base: VerdictContextBase,
  conflicts: IntegrityConflict[],
  hold: HoldSignalState,
  schedule: SafeHarvestComputation
): IntegrityAndVerdictResult {
  const { extracted, crossDocMismatch, epht } = base;
  const issues = collectHoldIssues({ conflicts, epht, hold, schedule });
  const { headerSuffix, countriesSummary, guidance } = resolvePrimaryHoldDescriptor({ conflicts, epht, hold, schedule });
  return finalizeVerdictResult(base, {
    verdict: "HOLD — RE-CERTIFICATION REQUIRED",
    verdictStatus: "Blocked",
    tone: "crimson",
    header: `HOLD — RE-CERTIFICATION REQUIRED ${headerSuffix}`,
    summary: `Lot ${extracted.lotId} (${extracted.farmId}) held pending re-certification: ${issues.join("; ")}.`,
    countriesSummary,
    safeHarvestDelayDays: 0,
    safeHarvestDate: null,
    safeHarvestGuidance: guidance,
    safeHarvestTimeline: crossDocMismatch ? undefined : schedule.safeHarvestTimeline,
    preventedLossInrCr: rules.economics.avgContainerLossInrCr,
  });
}

function buildDelayVerdictResult(
  base: VerdictContextBase,
  schedule: SafeHarvestComputation
): IntegrityAndVerdictResult {
  const { extracted, crossDocMismatch, integrityAlert, epht, passingMarkets, failingMarkets } = base;
  const safeDate = addDaysIso(extracted.harvestDate, schedule.safeHarvestDelayDays);
  const activeWd = schedule.activeTreatmentWithdrawalHold;
  const effectivePassing = activeWd ? [] : passingMarkets;
  const effectiveFailing: MarketCode[] = activeWd ? ["USA", "EU", "Japan", "China"] : failingMarkets;
  const passStr = effectivePassing.length > 0 ? effectivePassing.join(" & ") : "None yet";
  const failStr = effectiveFailing.length > 0 ? effectiveFailing.join(" & ") : "Target Markets";
  const tl = schedule.safeHarvestTimeline;

  return finalizeVerdictResult(
    { extracted, crossDocMismatch, integrityAlert, epht, passingMarkets: effectivePassing, failingMarkets: effectiveFailing },
    {
      verdict: "DELAY HARVEST",
      verdictStatus: "Partially Eligible",
      tone: "ochre",
      header: activeWd
        ? `DELAY HARVEST — Hold ${schedule.safeHarvestDelayDays}d (${tl?.drugName ?? "Treatment"} Withdrawal Incomplete)`
        : `DELAY HARVEST — Hold ${schedule.safeHarvestDelayDays}d for ${failStr} (${passStr} Eligible)`,
      summary: activeWd
        ? `Lot ${extracted.lotId} has an active ${tl?.withdrawalDays}-day ${tl?.drugName} withdrawal (${schedule.safeHarvestDelayDays}d remaining until ${safeDate}). Hold all export markets until withdrawal completes and a post-withdrawal retest passes.`
        : `Lot ${extracted.lotId} clears ${passStr} (OTC ${schedule.otcReading.toFixed(1)} µg/kg), but fails ${failStr} 100 µg/kg limit / withdrawal period. Delay harvest ${schedule.safeHarvestDelayDays} days until ${safeDate}.`,
      countriesSummary: activeWd ? "None (Active Withdrawal Hold)" : effectivePassing.join(", ") || "Delay Required",
      safeHarvestDelayDays: schedule.safeHarvestDelayDays,
      safeHarvestDate: safeDate,
      safeHarvestGuidance: activeWd
        ? `Hold all export markets ${schedule.safeHarvestDelayDays} days until ${safeDate} and complete post-withdrawal MPEDA e-PHT verification.`
        : `Delay pond harvest by ${schedule.safeHarvestDelayDays} days (Earliest Safe Harvest: ${safeDate}) to clear ${failStr} MRLs.`,
      safeHarvestTimeline: tl,
      preventedLossInrCr: rules.economics.avgContainerLossInrCr,
    }
  );
}

/** Agent 3: Cross-Document Fraud Detector, MPEDA e-PHT Validity Gate & Safe Harvest Calculator. */
export function evaluateIntegrityAndVerdict(
  extracted: ExtractedLotData,
  compliance: ComplianceEvaluationResult
): IntegrityAndVerdictResult {
  const epht = evaluateEphtMeta(extracted);
  const conflicts = detectCrossDocConflicts(extracted, epht.harvestDateVerified, epht.ephtIssueVerified, epht.ephtAgeDays);
  const crossDocMismatch = conflicts.length > 0;
  const integrityAlert: IntegrityMismatchAlert = {
    detected: crossDocMismatch,
    summary: crossDocMismatch
      ? `${conflicts.length} cross-document conflict(s) detected across submitted files`
      : "All submitted records agree on CAA Farm ID, Pond ID, Lot ID, Species & timeline.",
    conflicts,
  };
  const marketStatuses: Array<[MarketCode, "PASS" | "FAIL"]> = [
    ["USA", compliance.markets.USA.status],
    ["EU", compliance.markets.EU.status],
    ["Japan", compliance.markets.Japan.status],
    ["China", compliance.markets.China.status],
  ];
  const passingMarkets = marketStatuses.filter(([, s]) => s === "PASS").map(([c]) => c);
  const failingMarkets = marketStatuses.filter(([, s]) => s === "FAIL").map(([c]) => c);
  const base: VerdictContextBase = { extracted, crossDocMismatch, integrityAlert, epht, passingMarkets, failingMarkets };
  const schedule = computeSafeHarvestSchedule(extracted, compliance.caaBannedDetected, epht.harvestDateVerified);

  if (compliance.caaBannedDetected) return buildBannedVerdictResult(base, compliance);
  const hold = evaluateHoldSignals({ extracted, compliance, schedule, epht, passingCount: passingMarkets.length });
  const requiresHold =
    crossDocMismatch || epht.isEphtExpired || epht.isEphtUnverified || hold.incompletePanel || hold.needsPostWithdrawalSample;
  if (requiresHold) return buildHoldVerdictResult(base, conflicts, hold, schedule);
  if (schedule.safeHarvestDelayDays > 0 || failingMarkets.length > 0) return buildDelayVerdictResult(base, schedule);

  return finalizeVerdictResult(base, {
    verdict: "CLEARED FOR EXPORT",
    verdictStatus: "Export Ready",
    tone: "sage",
    header: "CLEARED FOR EXPORT — All 4 Markets Eligible",
    summary: `Lot ${extracted.lotId} (${extracted.farmId}, ${extracted.pondNumber}) passed CAA 75-ban screening, cross-document verification, MPEDA e-PHT (${epht.ephtAgeDays}d ≤ 20d), and USA/EU/Japan/China MRL thresholds.`,
    countriesSummary: "USA, EU, Japan, China",
    safeHarvestDelayDays: 0,
    safeHarvestDate: extracted.harvestDate,
    safeHarvestGuidance: `Cleared for immediate export harvest on planned date ${extracted.harvestDate}.`,
    safeHarvestTimeline: undefined,
    preventedLossInrCr: 0,
  });
}
