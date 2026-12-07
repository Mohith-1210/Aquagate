import rules from "@/data/regulatory-rules.json";
import type { ComplianceEvaluationResult, MarketCode } from "@/lib/compliance/compliance-engine";
import { addDaysIso, diffCalendarDays } from "@/lib/extraction/deterministic-parser";
import { computeSafeHarvestSchedule } from "@/lib/compliance/safe-harvest-calc";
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

function normalizeId(val: string | undefined): string {
  return (val ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function normalizeSpecies(val: string | undefined): string {
  const s = (val ?? "").toLowerCase();
  if (s.includes("vannamei") || s.includes("whiteleg") || s.includes("pacific white"))
    return "penaeus_vannamei";
  if (s.includes("monodon") || s.includes("black tiger")) return "penaeus_monodon";
  return s.replace(/[^a-z]/g, "");
}

function detectCrossDocConflicts(
  extracted: ExtractedLotData,
  harvestDateVerified: boolean,
  ephtIssueVerified: boolean,
  ephtAgeDays: number
): IntegrityConflict[] {
  const conflicts: IntegrityConflict[] = [];

  const uniqueFarms = new Map<string, { raw: string; files: string[] }>();
  for (const c of extracted.documentClaims.filter((c) => Boolean(c.farmId?.trim()))) {
    const norm = normalizeId(c.farmId);
    if (!norm) continue;
    const hit = uniqueFarms.get(norm);
    if (hit) hit.files.push(c.fileName);
    else uniqueFarms.set(norm, { raw: c.farmId!.trim(), files: [c.fileName] });
  }
  if (uniqueFarms.size > 1) {
    const vals = Array.from(uniqueFarms.values());
    conflicts.push({
      field: "CROSS_DOC_MISMATCH (CAA Farm ID)",
      details: `Conflicting CAA Farm IDs across dossier (${vals.map((v) => `${v.raw} in ${v.files.join(", ")}`).join(" vs. ")})`,
      conflictingFiles: vals.flatMap((v) => v.files),
    });
  }

  const uniquePonds = new Map<string, { raw: string; files: string[] }>();
  for (const c of extracted.documentClaims.filter((c) => Boolean(c.pondNumber?.trim()))) {
    const norm = normalizeId(c.pondNumber);
    if (!norm) continue;
    const hit = uniquePonds.get(norm);
    if (hit) hit.files.push(c.fileName);
    else uniquePonds.set(norm, { raw: c.pondNumber!.trim(), files: [c.fileName] });
  }
  if (uniquePonds.size > 1) {
    const vals = Array.from(uniquePonds.values());
    conflicts.push({
      field: "CROSS_DOC_MISMATCH (Pond ID)",
      details: `Conflicting Pond numbers across documents (${vals.map((v) => `${v.raw} in ${v.files.join(", ")}`).join(" vs. ")})`,
      conflictingFiles: vals.flatMap((v) => v.files),
    });
  }

  const uniqueLots = new Map<string, { raw: string; files: string[] }>();
  for (const c of extracted.documentClaims.filter((c) => Boolean(c.lotId?.trim()))) {
    const norm = normalizeId(c.lotId);
    if (!norm) continue;
    const hit = uniqueLots.get(norm);
    if (hit) hit.files.push(c.fileName);
    else uniqueLots.set(norm, { raw: c.lotId!.trim(), files: [c.fileName] });
  }
  if (uniqueLots.size > 1) {
    const vals = Array.from(uniqueLots.values());
    conflicts.push({
      field: "CROSS_DOC_MISMATCH (Lot ID)",
      details: `Conflicting Lot IDs across dossier (${vals.map((v) => `${v.raw} in ${v.files.join(", ")}`).join(" vs. ")})`,
      conflictingFiles: vals.flatMap((v) => v.files),
    });
  }

  const uniqueSpecies = new Map<string, { raw: string; files: string[] }>();
  for (const c of extracted.documentClaims.filter((c) => Boolean(c.species?.trim()))) {
    const norm = normalizeSpecies(c.species);
    if (!norm) continue;
    const hit = uniqueSpecies.get(norm);
    if (hit) hit.files.push(c.fileName);
    else uniqueSpecies.set(norm, { raw: c.species!.trim(), files: [c.fileName] });
  }
  if (uniqueSpecies.size > 1) {
    const vals = Array.from(uniqueSpecies.values());
    conflicts.push({
      field: "CROSS_DOC_MISMATCH (Species)",
      details: `Conflicting cultured species (${vals.map((v) => `${v.raw} in ${v.files.join(", ")}`).join(" vs. ")})`,
      conflictingFiles: vals.flatMap((v) => v.files),
    });
  }

  const ephtClaim = extracted.documentClaims.find((c) => c.docType === "mpeda_epht");
  const harvestClaim = extracted.documentClaims.find((c) => c.docType === "harvest_slip");
  if (harvestDateVerified && ephtIssueVerified && ephtAgeDays < 0) {
    conflicts.push({
      field: "CROSS_DOC_MISMATCH (Date Chronology)",
      details: `MPEDA e-PHT issue date (${extracted.ephtIssueDate}) falls AFTER Planned Harvest Date (${extracted.harvestDate}).`,
      conflictingFiles: [ephtClaim?.fileName || extracted.lotId, harvestClaim?.fileName || extracted.lotId],
    });
  }

  const issueIso = extracted.ephtIssueDate?.trim();
  const hasDoc04IssueStr = Boolean(issueIso && extracted.ephtIssueDateVerified !== false);
  if (
    extracted.ephtSampleDate &&
    issueIso &&
    (ephtIssueVerified || hasDoc04IssueStr) &&
    diffCalendarDays(issueIso, extracted.ephtSampleDate) < 0
  ) {
    conflicts.push({
      field: "CROSS_DOC_MISMATCH (Sampling Chronology)",
      details: `MPEDA e-PHT Sample Collection Date (${extracted.ephtSampleDate}) falls AFTER Certificate Issue Date (${issueIso}).`,
      conflictingFiles: [ephtClaim?.fileName || extracted.lotId],
    });
  }

  if (harvestDateVerified) {
    for (const inp of extracted.inputsUsed) {
      if (inp.applicationDateVerified === false || !inp.applicationDate?.trim()) continue;
      if (diffCalendarDays(extracted.harvestDate, inp.applicationDate) < 0) {
        conflicts.push({
          field: "CROSS_DOC_MISMATCH (Treatment Chronology)",
          details: `Doc 03 treatment (${inp.name}) logged on ${inp.applicationDate} follows Planned Harvest Date (${extracted.harvestDate}).`,
          conflictingFiles: [inp.sourceFile || extracted.lotId],
        });
      }
    }
  }

  return conflicts;
}

/**
 * Agent 3: Cross-Document Fraud Detector, MPEDA e-PHT Validity Gate & Safe Harvest Calculator.
 */
export function evaluateIntegrityAndVerdict(
  extracted: ExtractedLotData,
  compliance: ComplianceEvaluationResult
): IntegrityAndVerdictResult {
  const harvestDateVerified =
    extracted.harvestDateVerified !== false && Boolean(extracted.harvestDate?.trim());
  const ephtIssueVerified =
    harvestDateVerified &&
    extracted.ephtIssueDateVerified !== false &&
    (Boolean(extracted.ephtIssueDate?.trim()) || extracted.ePhtAgeDays >= 0);
  const ephtMaxDays = rules.mpedaShaphari.ePhtMaxValidityDays;
  const ephtAgeDays = ephtIssueVerified ? extracted.ePhtAgeDays : -1;
  const ephtExpired = ephtIssueVerified && ephtAgeDays > ephtMaxDays;
  const ephtUnverified = !ephtIssueVerified;
  const ephtDaysOverdue = ephtExpired ? ephtAgeDays - ephtMaxDays : 0;

  const conflicts = detectCrossDocConflicts(extracted, harvestDateVerified, ephtIssueVerified, ephtAgeDays);
  const crossDocMismatch = conflicts.length > 0;
  const integrityAlert: IntegrityMismatchAlert = {
    detected: crossDocMismatch,
    summary: crossDocMismatch
      ? `${conflicts.length} cross-document conflict(s) detected across submitted files`
      : "All submitted records agree on CAA Farm ID, Pond ID, Lot ID, Species & timeline.",
    conflicts,
  };

  const marketStatusPairs: Array<[MarketCode, "PASS" | "FAIL"]> = [
    ["USA", compliance.markets.USA.status],
    ["EU", compliance.markets.EU.status],
    ["Japan", compliance.markets.Japan.status],
    ["China", compliance.markets.China.status],
  ];
  const passingMarkets = marketStatusPairs.filter(([, s]) => s === "PASS").map(([c]) => c);
  const failingMarkets = marketStatusPairs.filter(([, s]) => s === "FAIL").map(([c]) => c);

  const schedule = computeSafeHarvestSchedule(extracted, compliance.caaBannedDetected, harvestDateVerified);
  const {
    permittedInputs,
    otcReading,
    safeHarvestDelayDays,
    safeHarvestTimeline,
    activeTreatmentWithdrawalHold,
    latestCompletedTreatment,
  } = schedule;

  if (compliance.caaBannedDetected) {
    const primaryBan = compliance.bannedFindings[0];
    const banStr = primaryBan
      ? `${primaryBan.name}${primaryBan.measuredUgKg > 0 ? ` (${primaryBan.measuredUgKg.toFixed(2)} µg/kg)` : ""}`
      : "Prohibited CAA substance";
    const ephtStr = ephtExpired
      ? `; e-PHT report is also ${ephtAgeDays} days old (${ephtDaysOverdue}d past ${ephtMaxDays}d cap)`
      : "";
    return {
      crossDocMismatch,
      integrityAlert,
      ephtAgeDays,
      ephtExpired,
      ephtDaysOverdue,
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
      passingMarkets,
      failingMarkets,
      preventedLossInrCr: rules.economics.avgContainerLossInrCr,
    };
  }

  const incompletePanel = !compliance.corePanelComplete;
  const missingHarvestDate = extracted.harvestDateVerified === false;
  const hasExplicitIssueStr = Boolean(extracted.ephtIssueDate?.trim());

  const verifiedSampleIso = extracted.ephtSampleDate?.trim() || "";
  const verifiedIssueIso = ephtIssueVerified && hasExplicitIssueStr ? extracted.ephtIssueDate.trim() : "";
  const samplePredatesCompletion = Boolean(
    latestCompletedTreatment &&
    !activeTreatmentWithdrawalHold &&
    ((verifiedSampleIso && verifiedSampleIso < latestCompletedTreatment.completeDate) ||
      (verifiedIssueIso && verifiedIssueIso < latestCompletedTreatment.completeDate) ||
      (verifiedSampleIso && verifiedIssueIso && diffCalendarDays(verifiedIssueIso, verifiedSampleIso) < 0))
  );
  const sampleDateUnverifiedBeforeClearance = Boolean(
    latestCompletedTreatment &&
    !activeTreatmentWithdrawalHold &&
    passingMarkets.length > 0 &&
    !verifiedSampleIso
  );
  const unverifiedWdClearanceBlock = Boolean(
    !compliance.caaBannedDetected &&
    !activeTreatmentWithdrawalHold &&
    passingMarkets.length > 0 &&
    permittedInputs.some((i) => i.withdrawalDaysVerified !== true)
  );
  const needsPostWithdrawalSample =
    samplePredatesCompletion || sampleDateUnverifiedBeforeClearance || unverifiedWdClearanceBlock;

  if (crossDocMismatch || ephtExpired || ephtUnverified || incompletePanel || needsPostWithdrawalSample) {
    const issues: string[] = [];
    if (crossDocMismatch && conflicts[0]) issues.push(conflicts[0].details);
    if (ephtExpired)
      issues.push(
        `MPEDA e-PHT report age is ${ephtAgeDays} days (${ephtDaysOverdue}d past mandatory ${ephtMaxDays}-day validity window)`
      );
    else if (ephtUnverified) {
      issues.push(
        missingHarvestDate && hasExplicitIssueStr
          ? "Planned harvest date missing or unverified in Doc 05 — MPEDA e-PHT 20-day validity window unverifiable"
          : missingHarvestDate
            ? "Planned harvest date (Doc 05) and MPEDA e-PHT issue date (Doc 04) missing or unverified"
            : "MPEDA e-PHT issue date missing or unverified in Doc 04"
      );
    }
    if (incompletePanel)
      issues.push("Doc 04 missing explicit readings for one or more required target analytes");
    if ((samplePredatesCompletion || sampleDateUnverifiedBeforeClearance) && latestCompletedTreatment) {
      issues.push(
        samplePredatesCompletion
          ? `Doc 04 sample predates ${latestCompletedTreatment.inp.name} withdrawal completion (${latestCompletedTreatment.completeDate})`
          : `Doc 04 omits verified sample collection date confirming post-${latestCompletedTreatment.completeDate} withdrawal testing`
      );
    }
    if (unverifiedWdClearanceBlock) {
      issues.push(
        "Doc 03 treatment omits a verified label withdrawal period — cannot clear export from estimated withdrawal defaults"
      );
    }

    const headerSuffix = crossDocMismatch
      ? "(Cross-Document Mismatch)"
      : ephtUnverified
        ? missingHarvestDate && hasExplicitIssueStr
          ? "(Missing Doc 05 Harvest Date)"
          : missingHarvestDate
            ? "(Missing Harvest & e-PHT Dates)"
            : "(Missing e-PHT Issue Date)"
        : incompletePanel
          ? "(Incomplete Residue Panel)"
          : unverifiedWdClearanceBlock
            ? "(Unverified Doc 03 Withdrawal Period)"
            : needsPostWithdrawalSample
              ? "(Post-Withdrawal Sample Required)"
              : "(Expired MPEDA e-PHT)";

    const countriesSummary = crossDocMismatch
      ? "Hold (Doc Mismatch)"
      : ephtUnverified
        ? missingHarvestDate && hasExplicitIssueStr
          ? "Hold (Harvest Date Missing)"
          : "Hold (Dates Unverified)"
        : incompletePanel
          ? "Hold (Incomplete Lab Panel)"
          : unverifiedWdClearanceBlock
            ? "Hold (Confirm Doc 03 WD)"
            : needsPostWithdrawalSample
              ? "Hold (Post-WD Sample Needed)"
              : "Hold (Fresh e-PHT Required)";

    const hasIdentityConflict = conflicts.some((c) => /farm|pond|lot|species/i.test(c.field));
    const hasSamplingChronologyOnly =
      crossDocMismatch &&
      !hasIdentityConflict &&
      conflicts.every((c) => c.field.includes("Sampling Chronology"));
    const safeHarvestGuidance = crossDocMismatch
      ? hasSamplingChronologyOnly
        ? "Correct and re-issue the Doc 04 MPEDA e-PHT lab certificate so Sample Collection Date precedes Certificate Issue Date."
        : hasIdentityConflict
          ? "Resolve farm/pond/lot discrepancies and obtain corrected attested certificates."
          : "Resolve the date chronology discrepancy across Doc 03 / Doc 04 / Doc 05 and obtain corrected attested certificates."
      : ephtUnverified
        ? missingHarvestDate && hasExplicitIssueStr
          ? "Provide an attested Doc 05 Harvest Batch Slip with explicit Planned Harvest Date."
          : missingHarvestDate
            ? "Provide verified Planned Harvest Date (Doc 05) and MPEDA e-PHT issue date (Doc 04)."
            : "Provide an attested MPEDA e-PHT certificate showing issue date (≤ 20 days prior to harvest)."
        : incompletePanel
          ? "Upload a complete accredited MPEDA e-PHT lab report with explicit readings for Chloramphenicol, Nitrofurans, Malachite Green, and Oxytetracycline."
          : unverifiedWdClearanceBlock
            ? "Confirm and submit an updated Doc 03 Input Log showing the printed label withdrawal period before clearing export."
            : needsPostWithdrawalSample && latestCompletedTreatment
              ? `Collect a fresh passing MPEDA e-PHT sample on or after ${latestCompletedTreatment.inp.name} withdrawal completion (${latestCompletedTreatment.completeDate}).`
              : safeHarvestTimeline?.required && safeHarvestTimeline.activeTreatmentWithdrawalHold
                ? `Complete ${safeHarvestTimeline.drugName} withdrawal (${safeHarvestTimeline.withdrawalCompleteDate}) before fresh MPEDA e-PHT sampling (bookable from ${safeHarvestTimeline.earliestEphtBookingDate}; current report is ${ephtAgeDays}d old).`
                : `Draw a fresh MPEDA e-PHT sample at pond-side (current report is ${ephtAgeDays}d old vs ${ephtMaxDays}d max).`;

    return {
      crossDocMismatch,
      integrityAlert,
      ephtAgeDays,
      ephtExpired,
      ephtDaysOverdue,
      verdict: "HOLD — RE-CERTIFICATION REQUIRED",
      verdictStatus: "Blocked",
      tone: "crimson",
      header: `HOLD — RE-CERTIFICATION REQUIRED ${headerSuffix}`,
      summary: `Lot ${extracted.lotId} (${extracted.farmId}) held pending re-certification: ${issues.join("; ")}.`,
      countriesSummary,
      safeHarvestDelayDays: 0,
      safeHarvestDate: null,
      safeHarvestGuidance,
      safeHarvestTimeline: crossDocMismatch ? undefined : safeHarvestTimeline,
      passingMarkets,
      failingMarkets,
      preventedLossInrCr: rules.economics.avgContainerLossInrCr,
    };
  }

  if (safeHarvestDelayDays > 0 || failingMarkets.length > 0) {
    const safeDate = addDaysIso(extracted.harvestDate, safeHarvestDelayDays);
    const activeWithdrawalIncomplete = activeTreatmentWithdrawalHold;
    const effectivePassingMarkets = activeWithdrawalIncomplete ? [] : passingMarkets;
    const effectiveFailingMarkets: MarketCode[] = activeWithdrawalIncomplete
      ? ["USA", "EU", "Japan", "China"]
      : failingMarkets;
    const passStr = effectivePassingMarkets.length > 0 ? effectivePassingMarkets.join(" & ") : "None yet";
    const failStr =
      effectiveFailingMarkets.length > 0 ? effectiveFailingMarkets.join(" & ") : "Target Markets";
    return {
      crossDocMismatch,
      integrityAlert,
      ephtAgeDays,
      ephtExpired,
      ephtDaysOverdue,
      verdict: "DELAY HARVEST",
      verdictStatus: "Partially Eligible",
      tone: "ochre",
      header: activeWithdrawalIncomplete
        ? `DELAY HARVEST — Hold ${safeHarvestDelayDays}d (${safeHarvestTimeline?.drugName ?? "Treatment"} Withdrawal Incomplete)`
        : `DELAY HARVEST — Hold ${safeHarvestDelayDays}d for ${failStr} (${passStr} Eligible)`,
      summary: activeWithdrawalIncomplete
        ? `Lot ${extracted.lotId} has an active ${safeHarvestTimeline?.withdrawalDays}-day ${safeHarvestTimeline?.drugName} withdrawal (${safeHarvestDelayDays}d remaining until ${safeDate}). Hold all export markets until withdrawal completes and a post-withdrawal retest passes.`
        : `Lot ${extracted.lotId} clears ${passStr} (OTC ${otcReading.toFixed(1)} µg/kg), but fails ${failStr} 100 µg/kg limit / withdrawal period. Delay harvest ${safeHarvestDelayDays} days until ${safeDate}.`,
      countriesSummary: activeWithdrawalIncomplete
        ? "None (Active Withdrawal Hold)"
        : effectivePassingMarkets.join(", ") || "Delay Required",
      safeHarvestDelayDays,
      safeHarvestDate: safeDate,
      safeHarvestGuidance: activeWithdrawalIncomplete
        ? `Hold all export markets ${safeHarvestDelayDays} days until ${safeDate} and complete post-withdrawal MPEDA e-PHT verification.`
        : `Delay pond harvest by ${safeHarvestDelayDays} days (Earliest Safe Harvest: ${safeDate}) to clear ${failStr} MRLs.`,
      safeHarvestTimeline,
      passingMarkets: effectivePassingMarkets,
      failingMarkets: effectiveFailingMarkets,
      preventedLossInrCr: rules.economics.avgContainerLossInrCr,
    };
  }

  return {
    crossDocMismatch,
    integrityAlert,
    ephtAgeDays,
    ephtExpired,
    ephtDaysOverdue,
    verdict: "CLEARED FOR EXPORT",
    verdictStatus: "Export Ready",
    tone: "sage",
    header: "CLEARED FOR EXPORT — All 4 Markets Eligible",
    summary: `Lot ${extracted.lotId} (${extracted.farmId}, ${extracted.pondNumber}) passed CAA 75-ban screening, cross-document verification, MPEDA e-PHT (${ephtAgeDays}d ≤ 20d), and USA/EU/Japan/China MRL thresholds.`,
    countriesSummary: "USA, EU, Japan, China",
    safeHarvestDelayDays: 0,
    safeHarvestDate: extracted.harvestDate,
    safeHarvestGuidance: `Cleared for immediate export harvest on planned date ${extracted.harvestDate}.`,
    safeHarvestTimeline: undefined,
    passingMarkets,
    failingMarkets,
    preventedLossInrCr: 0,
  };
}
