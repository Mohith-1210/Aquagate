import { EU_RPA_UG_KG, OTC_LIMITS_UG_KG } from "@/lib/compliance/substance-registry";
import type { MarketVerdictCard } from "@/types/audit";

/** Target importing jurisdictions evaluated independently for every export lot. */
export type MarketCode = "USA" | "EU" | "Japan" | "China";
type BinaryMarketStatus = "PASS" | "FAIL";

/** Single prohibited antimicrobial finding detected in Doc 04 lab results or Doc 03 input logs. */
export interface BannedFindingRecord {
  key: string;
  name: string;
  measuredUgKg: number;
  source: "lab" | "input_log";
}

/** Per-market rule evaluation summary paired with UI card data. */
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

/** Statutory residue limits and legal citations configured per export jurisdiction. */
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

interface MarketRuleEvalInput {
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

interface MarketBreachRecord {
  rule: string;
  analyte: string;
  measured: number;
  limit: number;
  citation: string;
  reason: string;
  isZeroTol: boolean;
  unit: "µg/kg" | "days" | "conflict";
}

/** Ordered statutory market specification list for USA, EU, Japan, and China. */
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
    otcLimit: OTC_LIMITS_UG_KG.USA,
    otcCitation:
      "US FDA Compliance Program 7304.018 (2000 µg/kg tetracycline screening TTL; 21 CFR 556.500 applies to lobster/finfish — verify shrimp import tolerance)",
    requiresEpht20d: false,
  },
  {
    code: "EU",
    displayName: "EU (EFSA)",
    capLimit: EU_RPA_UG_KG.chloramphenicol,
    capCitation: "Commission Reg. (EU) 2019/1871 (Chloramphenicol RPA 0.15 µg/kg)",
    nitroLimit: EU_RPA_UG_KG.nitrofurans,
    nitroCitation: "Commission Reg. (EU) 2019/1871 (Nitrofurans RPA 0.50 µg/kg)",
    mgLimit: EU_RPA_UG_KG.malachiteGreen,
    mgCitation: "Commission Reg. (EU) 2019/1871 (Malachite Green RPA 0.50 µg/kg)",
    otcLimit: OTC_LIMITS_UG_KG.EU,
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
    otcLimit: OTC_LIMITS_UG_KG.Japan,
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
    otcLimit: OTC_LIMITS_UG_KG.China,
    otcCitation: "China GB 31650-2019 & GACC Decree 248 (OTC MRL 100 µg/kg)",
    requiresEpht20d: false,
  },
];

/** Primary Indian statutory citation prohibiting 75 aquaculture antimicrobial classes. */
export const CAA_ORDER_CITATION =
  "CAA Order dated June 3, 2026 (S.O. 1158(E) & S.O. 4338(E) — 75 Prohibited Antimicrobials)";

interface ZeroOrRpaBreachParams {
  val: number;
  limit: number;
  analyte: string;
  marketCode: MarketCode;
  ruleZero: string;
  ruleRpa: string;
  citation: string;
}

function formatZeroOrRpaBreach(params: ZeroOrRpaBreachParams): MarketBreachRecord | null {
  const { val, limit, analyte, marketCode, ruleZero, ruleRpa, citation } = params;
  if (val <= limit) return null;
  const isZero = limit === 0;
  const limitText = isZero ? "0.00 ND" : `${limit.toFixed(2)} µg/kg`;
  return {
    rule: isZero ? ruleZero : ruleRpa,
    analyte,
    measured: val,
    limit,
    citation,
    reason: `${analyte} ${val.toFixed(2)} µg/kg exceeds ${marketCode} limit (${limitText})`,
    isZeroTol: isZero,
    unit: "µg/kg",
  };
}

function collectResidueBreaches(cfg: MarketThresholdSpec, ctx: MarketRuleEvalInput): MarketBreachRecord[] {
  const checks = [
    formatZeroOrRpaBreach({
      val: ctx.capVal,
      limit: cfg.capLimit,
      analyte: "Chloramphenicol",
      marketCode: cfg.code,
      ruleZero: "ZERO_TOLERANCE_CAP",
      ruleRpa: "EU_RPA_CAP_EXCEEDED",
      citation: cfg.capCitation,
    }),
    formatZeroOrRpaBreach({
      val: ctx.nitroVal,
      limit: cfg.nitroLimit,
      analyte: "Nitrofurans",
      marketCode: cfg.code,
      ruleZero: "ZERO_TOLERANCE_NITROFURAN",
      ruleRpa: "EU_RPA_NITROFURAN_EXCEEDED",
      citation: cfg.nitroCitation,
    }),
    formatZeroOrRpaBreach({
      val: ctx.mgVal,
      limit: cfg.mgLimit,
      analyte: "Malachite Green",
      marketCode: cfg.code,
      ruleZero: "ZERO_TOLERANCE_MG",
      ruleRpa: "EU_RPA_MG_EXCEEDED",
      citation: cfg.mgCitation,
    }),
  ];
  const breaches = checks.filter((b): b is MarketBreachRecord => b !== null);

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
  return breaches;
}

function resolveEphtFailureReason(ctx: MarketRuleEvalInput): string {
  if (!ctx.ephtIssueVerified) {
    if (!ctx.harvestDateVerified && ctx.hasEphtIssueStr) {
      return "Planned harvest date missing or unverified in Doc 05 — e-PHT window unverifiable";
    }
    return !ctx.harvestDateVerified
      ? "Planned harvest date (Doc 05) and e-PHT issue date (Doc 04) missing or unverified"
      : "MPEDA e-PHT issue date missing or unverified in Doc 04";
  }
  return ctx.ephtAgeDays < 0
    ? `MPEDA e-PHT issue date follows planned harvest by ${Math.abs(ctx.ephtAgeDays)}d (chronology conflict)`
    : `MPEDA e-PHT issued ${ctx.ephtAgeDays}d before harvest (exceeds ${ctx.ephtMaxDays}d cap)`;
}

function appendPolicyBreaches(
  cfg: MarketThresholdSpec,
  ctx: MarketRuleEvalInput,
  breaches: MarketBreachRecord[]
): void {
  if (cfg.requiresEpht20d && !ctx.ephtValid) {
    breaches.push({
      rule: "EPHT_EXPIRED",
      analyte: "e-PHT Validity",
      measured: ctx.ephtIssueVerified ? ctx.ephtAgeDays : 0,
      limit: ctx.ephtMaxDays,
      citation: "Commission Reg. (EU) 2023/411 & MPEDA SHAPHARI 20-Day Validity Cap",
      reason: resolveEphtFailureReason(ctx),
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
}

function formatPrimaryBreachDisplays(primary: MarketBreachRecord, ephtIssueVerified: boolean) {
  if (primary.unit === "conflict") return { measuredDisplay: "Incomplete Panel", limitDisplay: "All 4 Core" };
  if (primary.unit === "days") {
    return {
      measuredDisplay: ephtIssueVerified ? `${primary.measured}d age` : "Unverified",
      limitDisplay: `≤ ${primary.limit}d`,
    };
  }
  const decimals = primary.measured >= 10 ? 1 : 2;
  const limitDisplay =
    primary.limit === 0
      ? "0.00 (ND)"
      : primary.limit < 1
        ? `RPA ${primary.limit.toFixed(2)}`
        : `MRL ${primary.limit.toFixed(0)}`;
  return { measuredDisplay: `${primary.measured.toFixed(decimals)} µg/kg`, limitDisplay };
}

function buildFailedMarketDecision(
  cfg: MarketThresholdSpec,
  ctx: MarketRuleEvalInput,
  breaches: MarketBreachRecord[],
  primary: MarketBreachRecord
): EvaluatedMarketDecision {
  const { measuredDisplay, limitDisplay } = formatPrimaryBreachDisplays(primary, ctx.ephtIssueVerified);
  const isPermittedOtcHoldOnly =
    !ctx.caaBannedDetected && breaches.every((b) => b.rule === "MRL_OTC_EXCEEDED");
  const uiStatus: MarketVerdictCard["status"] = isPermittedOtcHoldOnly ? "Delay" : "Fail";
  const uiTone: MarketVerdictCard["tone"] = isPermittedOtcHoldOnly ? "ochre" : "crimson";
  const hasIncompletePanelBreach = breaches.some((b) => b.rule === "INCOMPLETE_RESIDUE_PANEL");
  const combinedReason =
    primary.rule === "MRL_OTC_EXCEEDED" && hasIncompletePanelBreach
      ? `${primary.reason}; incomplete Doc 04 panel (missing core target analytes)`
      : primary.reason;
  const omitNumericFields = primary.unit === "conflict" || primary.unit === "days";

  return {
    code: cfg.code,
    displayName: cfg.displayName,
    status: "FAIL",
    failingRule: primary.rule,
    extractedValueUgKg: omitNumericFields ? undefined : primary.measured,
    thresholdValueUgKg: omitNumericFields ? undefined : primary.limit,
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
      ...(omitNumericFields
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

function formatPassDisplayAndReason(cfg: MarketThresholdSpec, otcVal: number) {
  if (otcVal > 0) {
    const labelKind = cfg.code === "USA" ? "TTL" : "MRL";
    return {
      measuredDisplay: `${otcVal.toFixed(1)} µg/kg`,
      limitDisplay: `${labelKind} ${cfg.otcLimit.toFixed(0)}`,
      citation: cfg.otcCitation,
      reason:
        cfg.code === "USA"
          ? `Oxytetracycline ${otcVal.toFixed(1)} µg/kg within FDA CP 7304.018 screening TTL (${cfg.otcLimit} µg/kg) — verify shrimp import tolerance`
          : `Oxytetracycline ${otcVal.toFixed(1)} µg/kg within ${cfg.code} MRL (${cfg.otcLimit} µg/kg)`,
    };
  }
  const capZero = cfg.capLimit === 0;
  return {
    measuredDisplay: "0.00 µg/kg (ND)",
    limitDisplay: capZero ? "0.00 (ND)" : `RPA ${cfg.capLimit.toFixed(2)}`,
    citation: cfg.capCitation,
    reason: `Core CAA banned classes ND & ${cfg.code} limits met`,
  };
}

function buildPassedMarketDecision(cfg: MarketThresholdSpec, otcVal: number): EvaluatedMarketDecision {
  const showOtc = otcVal > 0;
  const { measuredDisplay, limitDisplay, citation, reason } = formatPassDisplayAndReason(cfg, otcVal);
  const capZero = cfg.capLimit === 0;
  const measuredVal = showOtc ? otcVal : 0;
  const thresholdVal = showOtc ? cfg.otcLimit : cfg.capLimit;

  return {
    code: cfg.code,
    displayName: cfg.displayName,
    status: "PASS",
    failingRule: null,
    extractedValueUgKg: measuredVal,
    thresholdValueUgKg: thresholdVal,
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
      extractedValueUgKg: measuredVal,
      thresholdValueUgKg: thresholdVal,
      thresholdBar: {
        analyte: showOtc ? "Oxytetracycline" : "CAP Screen",
        measuredValue: measuredVal,
        limitValue: showOtc ? cfg.otcLimit : capZero ? 0.3 : cfg.capLimit,
        unit: "µg/kg",
        isZeroTolerance: !showOtc && capZero,
      },
    },
  };
}

/** Evaluates a single market configuration deterministically against lab readings & dossier checks. */
export function evaluateSingleMarketRule(
  cfg: MarketThresholdSpec,
  ctx: MarketRuleEvalInput
): EvaluatedMarketDecision {
  const breaches = collectResidueBreaches(cfg, ctx);
  appendPolicyBreaches(cfg, ctx, breaches);
  const primary = breaches[0];
  if (primary) return buildFailedMarketDecision(cfg, ctx, breaches, primary);
  return buildPassedMarketDecision(cfg, ctx.otcVal);
}
