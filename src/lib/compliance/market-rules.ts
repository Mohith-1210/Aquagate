import rules from "@/data/regulatory-rules.json";
import type { MarketVerdictCard } from "@/types/audit";

export type MarketCode = "USA" | "EU" | "Japan" | "China";
type BinaryMarketStatus = "PASS" | "FAIL";

export interface BannedFindingRecord {
  key: string;
  name: string;
  measuredUgKg: number;
  source: "lab" | "input_log";
}

export interface EvaluatedMarketDecision {
  code: MarketCode;
  displayName: string;
  status: BinaryMarketStatus;
  failingRule: string | null;
  extractedValueUgKg?: number;
  thresholdValueUgKg?: number;
  measuredDisplay: string;
  limitDisplay: string;
  legalCitation: string;
  reason: string;
  card: MarketVerdictCard;
}

export interface MarketThresholdSpec {
  code: MarketCode;
  displayName: string;
  capLimit: number;
  capCitation: string;
  nitroLimit: number;
  nitroCitation: string;
  mgLimit: number;
  mgCitation: string;
  otcLimit: number;
  otcCitation: string;
  requiresEpht20d: boolean;
}

export const MARKET_THRESHOLD_SPECS: ReadonlyArray<MarketThresholdSpec> = [
  {
    code: "USA",
    displayName: "USA (FDA)",
    capLimit: 0,
    capCitation: "US FDA Import Alert 16-124 (0.00 µg/kg Zero Tolerance)",
    nitroLimit: 0,
    nitroCitation: "US FDA Import Alert 16-127 (0.00 µg/kg Zero Tolerance)",
    mgLimit: 0,
    mgCitation: "US FDA Import Alert 16-129 (0.00 µg/kg Unapproved Dye)",
    otcLimit: rules.markets.USA.mrlsUgKg.oxytetracycline.limit,
    otcCitation:
      "US FDA Compliance Program 7304.018 (2000 µg/kg tetracycline screening TTL; 21 CFR 556.500 applies to lobster/finfish — verify shrimp import tolerance)",
    requiresEpht20d: false,
  },
  {
    code: "EU",
    displayName: "EU (EFSA)",
    capLimit: 0.15,
    capCitation: "Commission Reg. (EU) 2019/1871 (Chloramphenicol RPA 0.15 µg/kg)",
    nitroLimit: 0.5,
    nitroCitation: "Commission Reg. (EU) 2019/1871 (Nitrofurans RPA 0.50 µg/kg)",
    mgLimit: 0.5,
    mgCitation: "Commission Reg. (EU) 2019/1871 (Malachite Green RPA 0.50 µg/kg)",
    otcLimit: rules.markets.EU.mrlsUgKg.oxytetracycline.limit,
    otcCitation: "Commission Reg. (EU) 37/2010 (Oxytetracycline MRL 100 µg/kg)",
    requiresEpht20d: true,
  },
  {
    code: "Japan",
    displayName: "Japan (MHLW)",
    capLimit: 0,
    capCitation: "Japan MHLW Positive List System (Chloramphenicol 0.00 µg/kg ND)",
    nitroLimit: 0,
    nitroCitation: "Japan MHLW Article 26 100% Inspection Order (Nitrofurans ND)",
    mgLimit: 0,
    mgCitation: "Japan MHLW Food Sanitation Act (Malachite Green ND)",
    otcLimit: rules.markets.Japan.mrlsUgKg.oxytetracycline.limit,
    otcCitation: "Japan MHLW Positive List Crustacean OTC MRL (200 µg/kg)",
    requiresEpht20d: false,
  },
  {
    code: "China",
    displayName: "China (GACC)",
    capLimit: 0,
    capCitation: "China GACC / MARA Announcement No. 250 (Chloramphenicol ND)",
    nitroLimit: 0,
    nitroCitation: "China GB 31650-2019 & GACC Zero Tolerance (Nitrofurans ND)",
    mgLimit: 0,
    mgCitation: "China GB 31650-2019 (Malachite Green ND)",
    otcLimit: rules.markets.China.mrlsUgKg.oxytetracycline.limit,
    otcCitation: "China GB 31650-2019 & GACC Decree 248 (OTC MRL 100 µg/kg)",
    requiresEpht20d: false,
  },
];

export const CAA_ORDER_CITATION =
  "CAA Order dated June 3, 2026 (S.O. 1158(E) & S.O. 4338(E) — 75 Prohibited Antimicrobials)";

/** Evaluates a single market configuration deterministically against lab readings & dossier checks. */
export function evaluateSingleMarketRule(
  cfg: MarketThresholdSpec,
  ctx: {
    capVal: number;
    nitroVal: number;
    mgVal: number;
    enroVal: number;
    otcVal: number;
    caaBannedDetected: boolean;
    bannedFindings: BannedFindingRecord[];
    ephtValid: boolean;
    ephtIssueVerified: boolean;
    ephtAgeDays: number;
    ephtMaxDays: number;
    harvestDateVerified: boolean;
    hasEphtIssueStr: boolean;
    corePanelComplete: boolean;
  }
): EvaluatedMarketDecision {
  const breaches: Array<{
    rule: string;
    analyte: string;
    measured: number;
    limit: number;
    citation: string;
    reason: string;
    isZeroTol: boolean;
    unit: "µg/kg" | "days" | "conflict";
  }> = [];

  if (ctx.capVal > cfg.capLimit) {
    breaches.push({
      rule: cfg.capLimit === 0 ? "ZERO_TOLERANCE_CAP" : "EU_RPA_CAP_EXCEEDED",
      analyte: "Chloramphenicol",
      measured: ctx.capVal,
      limit: cfg.capLimit,
      citation: cfg.capCitation,
      reason: `Chloramphenicol ${ctx.capVal.toFixed(2)} µg/kg exceeds ${cfg.code} limit (${cfg.capLimit === 0 ? "0.00 ND" : `${cfg.capLimit.toFixed(2)} µg/kg`})`,
      isZeroTol: cfg.capLimit === 0,
      unit: "µg/kg",
    });
  }

  if (ctx.nitroVal > cfg.nitroLimit) {
    breaches.push({
      rule: cfg.nitroLimit === 0 ? "ZERO_TOLERANCE_NITROFURAN" : "EU_RPA_NITROFURAN_EXCEEDED",
      analyte: "Nitrofurans",
      measured: ctx.nitroVal,
      limit: cfg.nitroLimit,
      citation: cfg.nitroCitation,
      reason: `Nitrofurans ${ctx.nitroVal.toFixed(2)} µg/kg exceeds ${cfg.code} limit (${cfg.nitroLimit === 0 ? "0.00 ND" : `${cfg.nitroLimit.toFixed(2)} µg/kg`})`,
      isZeroTol: cfg.nitroLimit === 0,
      unit: "µg/kg",
    });
  }

  if (ctx.mgVal > cfg.mgLimit) {
    breaches.push({
      rule: cfg.mgLimit === 0 ? "ZERO_TOLERANCE_MG" : "EU_RPA_MG_EXCEEDED",
      analyte: "Malachite Green",
      measured: ctx.mgVal,
      limit: cfg.mgLimit,
      citation: cfg.mgCitation,
      reason: `Malachite Green ${ctx.mgVal.toFixed(2)} µg/kg exceeds ${cfg.code} limit (${cfg.mgLimit === 0 ? "0.00 ND" : `${cfg.mgLimit.toFixed(2)} µg/kg`})`,
      isZeroTol: cfg.mgLimit === 0,
      unit: "µg/kg",
    });
  }

  if (ctx.enroVal > 0) {
    breaches.push({
      rule: "CAA_BANNED_SUBSTANCE",
      analyte: "Fluoroquinolone",
      measured: ctx.enroVal,
      limit: 0,
      citation: CAA_ORDER_CITATION,
      reason: `Prohibited fluoroquinolone detected (${ctx.enroVal.toFixed(2)} µg/kg)`,
      isZeroTol: true,
      unit: "µg/kg",
    });
  }

  const firstBan = ctx.bannedFindings[0];
  if (ctx.caaBannedDetected && breaches.length === 0 && firstBan) {
    breaches.push({
      rule: "CAA_BANNED_SUBSTANCE",
      analyte: firstBan.name,
      measured: firstBan.measuredUgKg,
      limit: 0,
      citation: CAA_ORDER_CITATION,
      reason: `India CAA 75-substance prohibition breached (${firstBan.name})`,
      isZeroTol: true,
      unit: "µg/kg",
    });
  }

  if (ctx.otcVal > cfg.otcLimit) {
    breaches.push({
      rule: "MRL_OTC_EXCEEDED",
      analyte: "Oxytetracycline",
      measured: ctx.otcVal,
      limit: cfg.otcLimit,
      citation: cfg.otcCitation,
      reason: `Oxytetracycline ${ctx.otcVal.toFixed(1)} µg/kg exceeds ${cfg.code} MRL (${cfg.otcLimit.toFixed(0)} µg/kg)`,
      isZeroTol: false,
      unit: "µg/kg",
    });
  }

  if (cfg.requiresEpht20d && !ctx.ephtValid) {
    const negativeAge = ctx.ephtIssueVerified && ctx.ephtAgeDays < 0;
    breaches.push({
      rule: "EPHT_EXPIRED",
      analyte: "e-PHT Validity",
      measured: ctx.ephtIssueVerified ? ctx.ephtAgeDays : 0,
      limit: ctx.ephtMaxDays,
      citation: "Commission Reg. (EU) 2023/411 & MPEDA SHAPHARI 20-Day Validity Cap",
      reason: !ctx.ephtIssueVerified
        ? !ctx.harvestDateVerified && ctx.hasEphtIssueStr
          ? "Planned harvest date missing or unverified in Doc 05 — e-PHT window unverifiable"
          : !ctx.harvestDateVerified
            ? "Planned harvest date (Doc 05) and e-PHT issue date (Doc 04) missing or unverified"
            : "MPEDA e-PHT issue date missing or unverified in Doc 04"
        : negativeAge
          ? `MPEDA e-PHT issue date follows planned harvest by ${Math.abs(ctx.ephtAgeDays)}d (chronology conflict)`
          : `MPEDA e-PHT issued ${ctx.ephtAgeDays}d before harvest (exceeds ${ctx.ephtMaxDays}d cap)`,
      isZeroTol: false,
      unit: "days",
    });
  }

  if (!ctx.corePanelComplete) {
    breaches.push({
      rule: "INCOMPLETE_RESIDUE_PANEL",
      analyte: "Residue Panel",
      measured: 0,
      limit: 4,
      citation: "India CAA / MPEDA Full 4-Analyte Screening Mandate",
      reason: `Incomplete Doc 04 panel — unprinted core target analytes cannot be assumed Non-Detected for ${cfg.code}`,
      isZeroTol: false,
      unit: "conflict",
    });
  }

  const primary = breaches[0];
  if (primary) {
    const measuredDisplay =
      primary.unit === "conflict"
        ? "Incomplete Panel"
        : primary.unit === "days"
          ? ctx.ephtIssueVerified
            ? `${primary.measured}d age`
            : "Unverified"
          : `${primary.measured.toFixed(primary.measured >= 10 ? 1 : 2)} µg/kg`;
    const limitDisplay =
      primary.unit === "conflict"
        ? "All 4 Core"
        : primary.unit === "days"
          ? `≤ ${primary.limit}d`
          : primary.limit === 0
            ? "0.00 (ND)"
            : primary.limit < 1
              ? `RPA ${primary.limit.toFixed(2)}`
              : `MRL ${primary.limit.toFixed(0)}`;

    const isPermittedOtcHoldOnly =
      !ctx.caaBannedDetected && breaches.every((b) => b.rule === "MRL_OTC_EXCEEDED");
    const uiStatus: MarketVerdictCard["status"] = isPermittedOtcHoldOnly ? "Delay" : "Fail";
    const uiTone: MarketVerdictCard["tone"] = isPermittedOtcHoldOnly ? "ochre" : "crimson";
    const hasIncompletePanelBreach = breaches.some((b) => b.rule === "INCOMPLETE_RESIDUE_PANEL");
    const combinedReason =
      primary.rule === "MRL_OTC_EXCEEDED" && hasIncompletePanelBreach
        ? `${primary.reason}; incomplete Doc 04 panel (missing core target analytes)`
        : primary.reason;
    const isConflictCountCard = primary.unit === "conflict";

    return {
      code: cfg.code,
      displayName: cfg.displayName,
      status: "FAIL",
      failingRule: primary.rule,
      extractedValueUgKg: isConflictCountCard || primary.unit === "days" ? undefined : primary.measured,
      thresholdValueUgKg: isConflictCountCard || primary.unit === "days" ? undefined : primary.limit,
      measuredDisplay,
      limitDisplay,
      legalCitation: primary.citation,
      reason: combinedReason,
      card: {
        name: cfg.displayName,
        code: cfg.code,
        status: uiStatus,
        tone: uiTone,
        measured: measuredDisplay,
        limit: limitDisplay,
        reason: combinedReason,
        failingRule: primary.rule,
        legalCitation: primary.citation,
        ...(isConflictCountCard || primary.unit === "days"
          ? {}
          : { extractedValueUgKg: primary.measured, thresholdValueUgKg: primary.limit }),
        thresholdBar: {
          analyte: primary.analyte,
          measuredValue: primary.measured,
          limitValue: primary.limit,
          unit: primary.unit,
          isZeroTolerance: primary.isZeroTol,
          unavailable:
            primary.unit === "conflict" ||
            (primary.unit === "days" && (!ctx.ephtIssueVerified || ctx.ephtAgeDays < 0)),
        },
      },
    };
  }

  const showOtc = ctx.otcVal > 0;
  const measuredDisplay = showOtc ? `${ctx.otcVal.toFixed(1)} µg/kg` : "0.00 µg/kg (ND)";
  const limitDisplay = showOtc
    ? cfg.code === "USA"
      ? `TTL ${cfg.otcLimit.toFixed(0)}`
      : `MRL ${cfg.otcLimit.toFixed(0)}`
    : cfg.capLimit === 0
      ? "0.00 (ND)"
      : `RPA ${cfg.capLimit.toFixed(2)}`;
  const citation = showOtc ? cfg.otcCitation : cfg.capCitation;
  const reason = showOtc
    ? cfg.code === "USA"
      ? `Oxytetracycline ${ctx.otcVal.toFixed(1)} µg/kg within FDA CP 7304.018 screening TTL (${cfg.otcLimit} µg/kg) — verify shrimp import tolerance`
      : `Oxytetracycline ${ctx.otcVal.toFixed(1)} µg/kg within ${cfg.code} MRL (${cfg.otcLimit} µg/kg)`
    : `Core CAA banned classes ND & ${cfg.code} limits met`;

  return {
    code: cfg.code,
    displayName: cfg.displayName,
    status: "PASS",
    failingRule: null,
    extractedValueUgKg: showOtc ? ctx.otcVal : 0,
    thresholdValueUgKg: showOtc ? cfg.otcLimit : cfg.capLimit,
    measuredDisplay,
    limitDisplay,
    legalCitation: citation,
    reason,
    card: {
      name: cfg.displayName,
      code: cfg.code,
      status: "Pass",
      tone: "sage",
      measured: measuredDisplay,
      limit: limitDisplay,
      reason,
      legalCitation: citation,
      extractedValueUgKg: showOtc ? ctx.otcVal : 0,
      thresholdValueUgKg: showOtc ? cfg.otcLimit : cfg.capLimit,
      thresholdBar: {
        analyte: showOtc ? "Oxytetracycline" : "CAP Screen",
        measuredValue: showOtc ? ctx.otcVal : 0,
        limitValue: showOtc ? cfg.otcLimit : cfg.capLimit === 0 ? 0.3 : cfg.capLimit,
        unit: "µg/kg",
        isZeroTolerance: !showOtc && cfg.capLimit === 0,
      },
    },
  };
}
