import rules from "@/rules/market_mrl_rules.json";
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
  const ephtAgeDays =
    extracted.ephtIssueDate && extracted.harvestDate
      ? diffCalendarDays(extracted.harvestDate, extracted.ephtIssueDate)
      : extracted.ePhtAgeDays;
  const ephtMaxDays = rules.mpedaShaphari.ePhtMaxValidityDays;
  const ephtExpired = ephtAgeDays > ephtMaxDays;
  const ephtDaysOverdue = Math.max(0, ephtAgeDays - ephtMaxDays);

  if (ephtAgeDays < 0) {
    conflicts.push({
      field: "CROSS_DOC_MISMATCH (Chronology)",
      details: `Harvest Date (${extracted.harvestDate}) precedes MPEDA e-PHT Issue Date (${extracted.ephtIssueDate}).`,
      conflictingFiles: [extracted.lotId],
    });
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
  const marketCodes: MarketCode[] = ["USA", "EU", "Japan", "China"];
  const passingMarkets = marketCodes.filter((c) => compliance.markets[c].status === "PASS");
  const failingMarkets = marketCodes.filter((c) => compliance.markets[c].status === "FAIL");

  // Compute Safe Harvest Delay from permitted Doc 03 withdrawal period or OTC MRL exceedances
  let safeHarvestDelayDays = 0;
  let safeHarvestTimeline: SafeHarvestTimeline | undefined;

  const permittedInputs = extracted.inputsUsed.filter(
    (inp) => !/chloramphenicol|nitrofuran|furazolidone|malachite|enrofloxacin|ciprofloxacin/i.test(inp.name)
  );

  const otcReading =
    extracted.labAnalytesUgKg.find((a) => a.key === "oxytetracycline")?.measuredUgKg ?? 0;

  if (!compliance.caaBannedDetected && (permittedInputs.length > 0 || otcReading > 100)) {
    const primaryDrug = permittedInputs[0];
    const wdDays =
      primaryDrug?.withdrawalDays && primaryDrug.withdrawalDays < 999
        ? primaryDrug.withdrawalDays
        : (rules.withdrawalPeriodsDays[
            (primaryDrug?.name.toLowerCase() || "oxytetracycline") as keyof typeof rules.withdrawalPeriodsDays
          ] ?? 14);
    const appliedDate = primaryDrug?.applicationDate ?? addDaysIso(extracted.harvestDate, -Math.max(1, wdDays - 6));
    const elapsedDays = Math.max(0, diffCalendarDays(extracted.harvestDate, appliedDate));
    const daysShort = Math.max(0, wdDays - elapsedDays);

    if (daysShort > 0) {
      safeHarvestDelayDays = daysShort;
      const withdrawalCompleteDate = addDaysIso(appliedDate, wdDays);
      const earliestEphtBookingDate = addDaysIso(withdrawalCompleteDate, -5);
      const earliestSafeHarvestDate = addDaysIso(extracted.harvestDate, daysShort);
      safeHarvestTimeline = {
        required: true,
        drugName: primaryDrug?.name ?? "Oxytetracycline",
        withdrawalDays: wdDays,
        drugAppliedDate: appliedDate,
        withdrawalCompleteDate,
        earliestEphtBookingDate,
        earliestSafeHarvestDate,
        plannedHarvestDate: extracted.harvestDate,
        daysShort,
      };
    } else if (otcReading > 100) {
      // OTC still above EU/China MRL even after stated withdrawal: enforce conservative 4-day clearance hold
      safeHarvestDelayDays = 4;
      const earliestSafeHarvestDate = addDaysIso(extracted.harvestDate, safeHarvestDelayDays);
      safeHarvestTimeline = {
        required: true,
        drugName: primaryDrug?.name ?? "Oxytetracycline",
        withdrawalDays: wdDays,
        drugAppliedDate: appliedDate,
        withdrawalCompleteDate: earliestSafeHarvestDate,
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

  if (crossDocMismatch || (ephtExpired && passingMarkets.length < 4)) {
    const issues: string[] = [];
    if (crossDocMismatch) issues.push(conflicts[0].details);
    if (ephtExpired) {
      issues.push(
        `MPEDA e-PHT report age is ${ephtAgeDays} days (${ephtDaysOverdue}d past mandatory ${ephtMaxDays}-day validity window)`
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
        : "HOLD — RE-CERTIFICATION REQUIRED (Expired MPEDA e-PHT)",
      summary: `Lot ${extracted.lotId} (${extracted.farmId}) held pending re-certification: ${issues.join("; ")}.`,
      countriesSummary: crossDocMismatch ? "Hold (Doc Mismatch)" : "Hold (Fresh e-PHT Required)",
      safeHarvestDelayDays: 0,
      safeHarvestDate: null,
      safeHarvestGuidance: crossDocMismatch
        ? "Resolve farm/pond/lot discrepancies and obtain corrected attested certificates."
        : `Draw a fresh MPEDA e-PHT sample at pond-side (current report is ${ephtAgeDays}d old vs ${ephtMaxDays}d max).`,
      safeHarvestTimeline: undefined,
      passingMarkets,
      failingMarkets,
      preventedLossInrCr: rules.economics.avgContainerLossInrCr,
    };
  }

  if (ephtExpired) {
    return {
      crossDocMismatch,
      integrityAlert,
      ephtAgeDays,
      ephtExpired,
      ephtDaysOverdue,
      verdict: "HOLD — RE-CERTIFICATION REQUIRED",
      verdictStatus: "Blocked",
      tone: "crimson",
      header: "HOLD — RE-CERTIFICATION REQUIRED (Expired MPEDA e-PHT)",
      summary: `Lot ${extracted.lotId} e-PHT certificate is ${ephtAgeDays} days old (${ephtDaysOverdue}d past ${ephtMaxDays}-day MPEDA limit). Re-sample pond before harvest.`,
      countriesSummary: "Hold (Fresh e-PHT Required)",
      safeHarvestDelayDays: 0,
      safeHarvestDate: null,
      safeHarvestGuidance: `Book a fresh MPEDA e-PHT re-test before deploying harvest nets.`,
      safeHarvestTimeline: undefined,
      passingMarkets,
      failingMarkets,
      preventedLossInrCr: rules.economics.avgContainerLossInrCr,
    };
  }

  if (safeHarvestDelayDays > 0 || failingMarkets.length > 0) {
    const safeDate = addDaysIso(extracted.harvestDate, safeHarvestDelayDays);
    const passStr = passingMarkets.length > 0 ? passingMarkets.join(" & ") : "None yet";
    const failStr = failingMarkets.length > 0 ? failingMarkets.join(" & ") : "Target EU/CN";
    return {
      crossDocMismatch,
      integrityAlert,
      ephtAgeDays,
      ephtExpired,
      ephtDaysOverdue,
      verdict: "DELAY HARVEST",
      verdictStatus: "Partially Eligible",
      tone: "ochre",
      header: `DELAY HARVEST — Hold ${safeHarvestDelayDays}d for ${failStr} (${passStr} Eligible)`,
      summary: `Lot ${extracted.lotId} clears ${passStr} (OTC ${otcReading.toFixed(1)} µg/kg), but fails ${failStr} 100 µg/kg limit / withdrawal period. Delay harvest ${safeHarvestDelayDays} days until ${safeDate}.`,
      countriesSummary: passingMarkets.join(", ") || "Delay Required",
      safeHarvestDelayDays,
      safeHarvestDate: safeDate,
      safeHarvestGuidance: `Delay pond harvest by ${safeHarvestDelayDays} days (Earliest Safe Harvest: ${safeDate}) to clear ${failStr} MRLs.`,
      safeHarvestTimeline,
      passingMarkets,
      failingMarkets,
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
