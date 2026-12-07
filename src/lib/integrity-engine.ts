import rules from "@/data/regulatory-rules.json";
import type { ComplianceEvaluationResult, MarketCode } from "@/lib/compliance-engine";
import { addDaysIso, diffCalendarDays } from "@/lib/deterministic-parser";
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
  if (s.includes("vannamei") || s.includes("whiteleg") || s.includes("pacific white")) {
    return "penaeus_vannamei";
  }
  if (s.includes("monodon") || s.includes("black tiger")) {
    return "penaeus_monodon";
  }
  return s.replace(/[^a-z]/g, "");
}

/**
 * Agent 3: Cross-Document Fraud Detector, MPEDA e-PHT Validity Gate & Safe Harvest Calculator.
 */
export function evaluateIntegrityAndVerdict(
  extracted: ExtractedLotData,
  compliance: ComplianceEvaluationResult
): IntegrityAndVerdictResult {
  const conflicts: IntegrityConflict[] = [];

  // 1. Check CAA Farm ID consistency across all documents reporting one
  const farmClaims = extracted.documentClaims.filter((c) => Boolean(c.farmId?.trim()));
  const uniqueFarms = new Map<string, { raw: string; files: string[] }>();
  for (const c of farmClaims) {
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

  // 2. Check Pond ID consistency across all documents
  const pondClaims = extracted.documentClaims.filter((c) => Boolean(c.pondNumber?.trim()));
  const uniquePonds = new Map<string, { raw: string; files: string[] }>();
  for (const c of pondClaims) {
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
      details: `Conflicting Pond IDs across dossier (${vals.map((v) => `${v.raw} in ${v.files.join(", ")}`).join(" vs. ")})`,
      conflictingFiles: vals.flatMap((v) => v.files),
    });
  }

  // 3. Check Lot ID consistency across documents that print a Lot ID
  const lotClaims = extracted.documentClaims.filter((c) => Boolean(c.lotId?.trim()));
  const uniqueLots = new Map<string, { raw: string; files: string[] }>();
  for (const c of lotClaims) {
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

  // 4. Check Species consistency across documents
  const speciesClaims = extracted.documentClaims.filter((c) => Boolean(c.species?.trim()));
  const uniqueSpecies = new Map<string, { raw: string; files: string[] }>();
  for (const c of speciesClaims) {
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
      details: `Species discrepancy across dossier (${vals.map((v) => `${v.raw} in ${v.files.join(", ")}`).join(" vs. ")})`,
      conflictingFiles: vals.flatMap((v) => v.files),
    });
  }

  // 5. Chronological sanity checks (e-PHT & stocking dates vs harvest date)
  const ephtIssueVerified =
    extracted.harvestDateVerified !== false &&
    extracted.ephtIssueDateVerified !== false &&
    (Boolean(extracted.ephtIssueDate?.trim()) || extracted.ePhtAgeDays >= 0);
  const ephtAgeDays = !ephtIssueVerified
    ? -1
    : extracted.ephtIssueDate && extracted.harvestDate
      ? diffCalendarDays(extracted.harvestDate, extracted.ephtIssueDate)
      : extracted.ePhtAgeDays;
  const ephtMaxDays = rules.mpedaShaphari.ePhtMaxValidityDays;
  const ephtExpired = ephtIssueVerified && ephtAgeDays > ephtMaxDays;
  const ephtUnverified = !ephtIssueVerified;
  const ephtDaysOverdue = ephtExpired ? Math.max(0, ephtAgeDays - ephtMaxDays) : 0;

  const harvestDateVerified =
    extracted.harvestDateVerified !== false && Boolean(extracted.harvestDate?.trim());

  if (ephtIssueVerified && ephtAgeDays < 0) {
    conflicts.push({
      field: "CROSS_DOC_MISMATCH (Chronology)",
      details: `Harvest Date (${extracted.harvestDate}) precedes MPEDA e-PHT Issue Date (${extracted.ephtIssueDate}).`,
      conflictingFiles: [extracted.lotId],
    });
  }

  const verifiedSampleIsoForConflict = extracted.ephtSampleDate?.trim() || "";
  const verifiedIssueIsoForConflict =
    ephtIssueVerified && Boolean(extracted.ephtIssueDate?.trim())
      ? extracted.ephtIssueDate.trim()
      : "";
  if (
    verifiedSampleIsoForConflict &&
    verifiedIssueIsoForConflict &&
    diffCalendarDays(verifiedIssueIsoForConflict, verifiedSampleIsoForConflict) < 0
  ) {
    conflicts.push({
      field: "CROSS_DOC_MISMATCH (Sample Chronology)",
      details: `Doc 04 Sample Collection Date (${verifiedSampleIsoForConflict}) follows MPEDA e-PHT Issue Date (${verifiedIssueIsoForConflict}).`,
      conflictingFiles: [extracted.lotId],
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

  const crossDocMismatch = conflicts.length > 0;
  const integrityAlert: IntegrityMismatchAlert = {
    detected: crossDocMismatch,
    summary: crossDocMismatch
      ? `${conflicts.length} cross-document conflict(s) detected across submitted files`
      : "All submitted records agree on CAA Farm ID, Pond ID, Lot ID, Species & timeline.",
    conflicts,
  };

  // Evaluate market pass/fail buckets
  const marketStatusPairs: Array<[MarketCode, "PASS" | "FAIL"]> = [
    ["USA", compliance.markets.USA.status],
    ["EU", compliance.markets.EU.status],
    ["Japan", compliance.markets.Japan.status],
    ["China", compliance.markets.China.status],
  ];
  const passingMarkets = marketStatusPairs
    .filter(([, status]) => status === "PASS")
    .map(([code]) => code);
  const failingMarkets = marketStatusPairs
    .filter(([, status]) => status === "FAIL")
    .map(([code]) => code);

  // Compute Safe Harvest Delay from permitted Doc 03 withdrawal period or OTC MRL exceedances
  let safeHarvestDelayDays = 0;
  let safeHarvestTimeline: SafeHarvestTimeline | undefined;
  let activeTreatmentWithdrawalHold = false;

  const permittedInputs = extracted.inputsUsed.filter(
    (inp) => !/chloramphenicol|nitrofuran|furazolidone|malachite|enrofloxacin|ciprofloxacin/i.test(inp.name)
  );

  const otcReading =
    extracted.labAnalytesUgKg.find((a) => a.key === "oxytetracycline")?.measuredUgKg ?? 0;

  let latestCompletedTreatment:
    | {
        inp: (typeof permittedInputs)[number];
        wdDays: number;
        appliedDate: string;
        completeDate: string;
      }
    | undefined;

  if (harvestDateVerified && !compliance.caaBannedDetected && (permittedInputs.length > 0 || otcReading > 100)) {
    const resolveWdDays = (inp?: (typeof permittedInputs)[number]) =>
      inp?.withdrawalDays && inp.withdrawalDays < 999
        ? inp.withdrawalDays
        : (rules.withdrawalPeriodsDays[
            (inp?.name.toLowerCase() || "oxytetracycline") as keyof typeof rules.withdrawalPeriodsDays
          ] ?? 14);

    let worstIncomplete:
      | {
          inp: (typeof permittedInputs)[number];
          wdDays: number;
          appliedDate: string;
          daysShort: number;
        }
      | undefined;

    for (const inp of permittedInputs) {
      const wdDays = resolveWdDays(inp);
      const hasVerifiedAppDate =
        inp.applicationDateVerified !== false && Boolean(inp.applicationDate?.trim());
      // Never compute negative elapsed time from an unverified placeholder date and skip active hold
      const appliedDate = hasVerifiedAppDate ? inp.applicationDate : extracted.harvestDate;
      const rawElapsed = hasVerifiedAppDate ? diffCalendarDays(extracted.harvestDate, appliedDate) : 0;
      if (hasVerifiedAppDate && rawElapsed < 0) continue; // Chronology conflicts are surfaced as crossDocMismatch HOLD
      if (hasVerifiedAppDate && inp.withdrawalDaysVerified === true) {
        const completeDate = addDaysIso(appliedDate, wdDays);
        if (!latestCompletedTreatment || completeDate > latestCompletedTreatment.completeDate) {
          latestCompletedTreatment = { inp, wdDays, appliedDate, completeDate };
        }
      }
      const daysShort = Math.max(0, wdDays - rawElapsed);
      if (daysShort > 0 && (!worstIncomplete || daysShort > worstIncomplete.daysShort)) {
        worstIncomplete = { inp, wdDays, appliedDate, daysShort };
      }
    }

    if (worstIncomplete) {
      activeTreatmentWithdrawalHold = true;
      const { inp, wdDays, appliedDate, daysShort } = worstIncomplete;
      const withdrawalCompleteDate = addDaysIso(appliedDate, wdDays);
      const earliestEphtBookingDate = addDaysIso(withdrawalCompleteDate, -5);
      const earliestSafeHarvestDate = addDaysIso(extracted.harvestDate, daysShort);
      safeHarvestDelayDays = daysShort;
      safeHarvestTimeline = {
        required: true,
        activeTreatmentWithdrawalHold: true,
        drugName: inp.name,
        withdrawalDays: wdDays,
        drugAppliedDate: appliedDate,
        dosage: inp.dosage,
        drugAppliedDateVerified: inp.applicationDateVerified,
        withdrawalDaysVerified: inp.withdrawalDaysVerified,
        withdrawalCompleteDate,
        earliestEphtBookingDate,
        earliestSafeHarvestDate,
        plannedHarvestDate: extracted.harvestDate,
        daysShort,
      };
    } else if (otcReading > 100) {
      // OTC still above EU/China MRL even after stated withdrawal: enforce conservative 4-day clearance hold without blaming unrelated drugs
      const matchingOtcRows = permittedInputs.filter((i) =>
        /oxytetracycline|\botc\b/i.test(i.name)
      );
      const primaryOtc = matchingOtcRows
        .slice()
        .sort((a, b) => (b.applicationDate || "").localeCompare(a.applicationDate || ""))[0];
      const wdDays = resolveWdDays(primaryOtc);
      const hasPrimaryOtcDate = Boolean(
        primaryOtc && primaryOtc.applicationDateVerified !== false && primaryOtc.applicationDate?.trim()
      );
      const appliedDate = hasPrimaryOtcDate
        ? primaryOtc.applicationDate
        : addDaysIso(extracted.harvestDate, -Math.max(1, wdDays - 6));
      safeHarvestDelayDays = 4;
      const earliestSafeHarvestDate = addDaysIso(extracted.harvestDate, safeHarvestDelayDays);
      // Keep nominal withdrawal completion date distinct from 4-day residue hold date when documented OTC dose exists
      const withdrawalCompleteDate = hasPrimaryOtcDate
        ? addDaysIso(appliedDate, wdDays)
        : earliestSafeHarvestDate;
      safeHarvestTimeline = {
        required: true,
        activeTreatmentWithdrawalHold: false,
        drugName: primaryOtc?.name ?? "Oxytetracycline",
        withdrawalDays: wdDays,
        drugAppliedDate: appliedDate,
        dosage: primaryOtc?.dosage,
        drugAppliedDateVerified: hasPrimaryOtcDate,
        withdrawalDaysVerified: primaryOtc?.withdrawalDaysVerified,
        withdrawalCompleteDate,
        earliestEphtBookingDate: addDaysIso(earliestSafeHarvestDate, -2),
        earliestSafeHarvestDate,
        plannedHarvestDate: extracted.harvestDate,
        daysShort: safeHarvestDelayDays,
      };
    }
  }

  // Final verdict state machine (strict statutory precedence)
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

  // Require evidence of a post-withdrawal lab sample before clearing export after antimicrobial treatment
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

  if (
    crossDocMismatch ||
    ((ephtExpired || ephtUnverified || incompletePanel || needsPostWithdrawalSample) && passingMarkets.length < 4)
  ) {
    const issues: string[] = [];
    if (crossDocMismatch) issues.push(conflicts[0].details);
    if (ephtExpired) {
      issues.push(
        `MPEDA e-PHT report age is ${ephtAgeDays} days (${ephtDaysOverdue}d past mandatory ${ephtMaxDays}-day validity window)`
      );
    } else if (ephtUnverified) {
      issues.push(
        missingHarvestDate && hasExplicitIssueStr
          ? "Planned harvest date missing or unverified in Doc 05 — MPEDA e-PHT 20-day validity window unverifiable"
          : missingHarvestDate
            ? "Planned harvest date (Doc 05) and MPEDA e-PHT issue date (Doc 04) missing or unverified"
            : "MPEDA e-PHT issue date missing or unverified in Doc 04"
      );
    }
    if (incompletePanel) {
      issues.push("Doc 04 missing explicit readings for one or more required target analytes");
    }
    if (samplePredatesCompletion || sampleDateUnverifiedBeforeClearance) {
      if (latestCompletedTreatment) {
        issues.push(
          samplePredatesCompletion
            ? `Doc 04 sample predates ${latestCompletedTreatment.inp.name} withdrawal completion (${latestCompletedTreatment.completeDate})`
            : `Doc 04 omits verified sample collection date confirming post-${latestCompletedTreatment.completeDate} withdrawal testing`
        );
      }
    }
    if (unverifiedWdClearanceBlock) {
      issues.push(
        "Doc 03 treatment omits a verified label withdrawal period — cannot clear export from estimated withdrawal defaults"
      );
    }
    return {
      crossDocMismatch,
      integrityAlert,
      ephtAgeDays,
      ephtExpired,
      ephtDaysOverdue,
      verdict: "HOLD — RE-CERTIFICATION REQUIRED",
      verdictStatus: "Blocked",
      tone: "crimson",
      header: crossDocMismatch
        ? "HOLD — RE-CERTIFICATION REQUIRED (Cross-Document Mismatch)"
        : ephtUnverified
          ? missingHarvestDate && hasExplicitIssueStr
            ? "HOLD — RE-CERTIFICATION REQUIRED (Missing Doc 05 Harvest Date)"
            : missingHarvestDate
              ? "HOLD — RE-CERTIFICATION REQUIRED (Missing Harvest & e-PHT Dates)"
              : "HOLD — RE-CERTIFICATION REQUIRED (Missing e-PHT Issue Date)"
          : incompletePanel
            ? "HOLD — RE-CERTIFICATION REQUIRED (Incomplete Residue Panel)"
            : unverifiedWdClearanceBlock
              ? "HOLD — RE-CERTIFICATION REQUIRED (Unverified Doc 03 Withdrawal Period)"
              : needsPostWithdrawalSample
                ? "HOLD — RE-CERTIFICATION REQUIRED (Post-Withdrawal Sample Required)"
                : "HOLD — RE-CERTIFICATION REQUIRED (Expired MPEDA e-PHT)",
      summary: `Lot ${extracted.lotId} (${extracted.farmId}) held pending re-certification: ${issues.join("; ")}.`,
      countriesSummary: crossDocMismatch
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
                : "Hold (Fresh e-PHT Required)",
      safeHarvestDelayDays: 0,
      safeHarvestDate: null,
      safeHarvestGuidance: crossDocMismatch
        ? "Resolve farm/pond/lot discrepancies and obtain corrected attested certificates."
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
                  : `Draw a fresh MPEDA e-PHT sample at pond-side (current report is ${ephtAgeDays}d old vs ${ephtMaxDays}d max).`,
      safeHarvestTimeline: crossDocMismatch ? undefined : safeHarvestTimeline,
      passingMarkets,
      failingMarkets,
      preventedLossInrCr: rules.economics.avgContainerLossInrCr,
    };
  }

  if (ephtExpired || ephtUnverified || incompletePanel || needsPostWithdrawalSample) {
    return {
      crossDocMismatch,
      integrityAlert,
      ephtAgeDays,
      ephtExpired,
      ephtDaysOverdue,
      verdict: "HOLD — RE-CERTIFICATION REQUIRED",
      verdictStatus: "Blocked",
      tone: "crimson",
      header: ephtUnverified
        ? missingHarvestDate && hasExplicitIssueStr
          ? "HOLD — RE-CERTIFICATION REQUIRED (Missing Doc 05 Harvest Date)"
          : missingHarvestDate
            ? "HOLD — RE-CERTIFICATION REQUIRED (Missing Harvest & e-PHT Dates)"
            : "HOLD — RE-CERTIFICATION REQUIRED (Missing e-PHT Issue Date)"
        : incompletePanel
          ? "HOLD — RE-CERTIFICATION REQUIRED (Incomplete Residue Panel)"
          : unverifiedWdClearanceBlock
            ? "HOLD — RE-CERTIFICATION REQUIRED (Unverified Doc 03 Withdrawal Period)"
            : needsPostWithdrawalSample
              ? "HOLD — RE-CERTIFICATION REQUIRED (Post-Withdrawal Sample Required)"
              : "HOLD — RE-CERTIFICATION REQUIRED (Expired MPEDA e-PHT)",
      summary: ephtUnverified
        ? missingHarvestDate && hasExplicitIssueStr
          ? `Lot ${extracted.lotId} lacks a verifiable Planned Harvest Date in Doc 05 (Doc 04 issue date: ${extracted.ephtIssueDate}). Confirm harvest date before export.`
          : missingHarvestDate
            ? `Lot ${extracted.lotId} lacks verifiable Planned Harvest Date (Doc 05) and e-PHT issue date (Doc 04). Confirm both dates before harvest.`
            : `Lot ${extracted.lotId} e-PHT certificate has no verifiable issue date in Doc 04. Verify or re-sample before harvest.`
        : incompletePanel
          ? `Lot ${extracted.lotId} is missing explicit printed readings for all four core target analytes in Doc 04. Verify complete panel before harvest.`
          : unverifiedWdClearanceBlock
            ? `Lot ${extracted.lotId} Doc 03 antimicrobial entry omits a verified label withdrawal period. Confirm the documented withdrawal period in Doc 03 before clearing export.`
            : needsPostWithdrawalSample
              ? latestCompletedTreatment
                ? samplePredatesCompletion
                  ? `Lot ${extracted.lotId} Doc 04 sample predates ${latestCompletedTreatment.inp.name} withdrawal completion (${latestCompletedTreatment.completeDate}). Submit a passing e-PHT sampled on or after ${latestCompletedTreatment.completeDate}.`
                  : `Lot ${extracted.lotId} Doc 04 lacks a verified sample collection date confirming testing on or after ${latestCompletedTreatment.inp.name} withdrawal completion (${latestCompletedTreatment.completeDate}). Confirm or re-sample before export.`
                : `Lot ${extracted.lotId} requires a verified post-withdrawal Doc 04 sample before export.`
              : `Lot ${extracted.lotId} e-PHT certificate is ${ephtAgeDays} days old (${ephtDaysOverdue}d past ${ephtMaxDays}-day MPEDA limit). Re-sample pond before harvest.`,
      countriesSummary: ephtUnverified
        ? missingHarvestDate && hasExplicitIssueStr
          ? "Hold (Harvest Date Missing)"
          : "Hold (Dates Unverified)"
        : incompletePanel
          ? "Hold (Incomplete Lab Panel)"
          : unverifiedWdClearanceBlock
            ? "Hold (Confirm Doc 03 WD)"
            : needsPostWithdrawalSample
              ? "Hold (Post-WD Sample Needed)"
              : "Hold (Fresh e-PHT Required)",
      safeHarvestDelayDays: 0,
      safeHarvestDate: null,
      safeHarvestGuidance: incompletePanel
        ? "Submit full accredited 4-analyte MPEDA e-PHT report before deploying harvest nets."
        : missingHarvestDate && hasExplicitIssueStr
          ? "Provide an attested Doc 05 Planned Harvest Date to verify the 20-day e-PHT window."
          : unverifiedWdClearanceBlock
            ? "Confirm or update Doc 03 with the printed label withdrawal period before clearing export."
            : needsPostWithdrawalSample && latestCompletedTreatment
              ? `Provide an attested passing MPEDA e-PHT with Sample Collection Date on or after ${latestCompletedTreatment.completeDate} (${latestCompletedTreatment.inp.name} withdrawal completion).`
              : safeHarvestTimeline?.required && safeHarvestTimeline.activeTreatmentWithdrawalHold
                ? `Complete ${safeHarvestTimeline.drugName} withdrawal (${safeHarvestTimeline.withdrawalCompleteDate}) before drawing a fresh MPEDA e-PHT sample (bookable from ${safeHarvestTimeline.earliestEphtBookingDate}).`
                : "Book a fresh MPEDA e-PHT re-test before deploying harvest nets.",
      safeHarvestTimeline,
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
    const failStr = effectiveFailingMarkets.length > 0 ? effectiveFailingMarkets.join(" & ") : "Target Markets";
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
