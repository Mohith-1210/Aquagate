import rules from "@/data/regulatory-rules.json";
import type { CanonicalAnalyteKey } from "@/lib/deterministic-parser";
import type { ExtractedLotData, MarketVerdictCard } from "@/types/audit";

export type MarketCode = "USA" | "EU" | "Japan" | "China";
export type BinaryMarketStatus = "PASS" | "FAIL";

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

export interface BannedFindingRecord {
  key: string;
  name: string;
  measuredUgKg: number;
  source: "lab" | "input_log";
}

export interface ComplianceEvaluationResult {
  caaBannedDetected: boolean;
  bannedFindings: BannedFindingRecord[];
  caaFailingRule: string | null;
  caaLegalCitation: string;
  ephtValid: boolean;
  ephtAgeDays: number;
  corePanelComplete: boolean;
  markets: Record<MarketCode, EvaluatedMarketDecision>;
  marketCards: MarketVerdictCard[];
}

/** Shared single-source check confirming all four core target analytes have explicit Doc 04 evidence. */
export function isCoreResiduePanelComplete(extracted: ExtractedLotData): boolean {
  const coreKeys = ["chloramphenicol", "aoz", "malachite_green", "oxytetracycline"] as const;
  return coreKeys.every((key) => {
    const hit = extracted.labAnalytesUgKg.find(
      (a) => a.key === key || (key === "aoz" && a.key === "nitrofurans")
    );
    return Boolean(hit && (hit.explicitlyPrinted === true || hit.measuredUgKg > 0));
  });
}

const CAA_BANNED_SET = new Set<string>([
  "chloramphenicol",
  "nitrofurans",
  "aoz",
  "amoz",
  "ahd",
  "sem",
  "malachite_green",
  "enrofloxacin",
  "ciprofloxacin",
  "furazolidone",
  "furaltadone",
  "nitrofurantoin",
  "nitrofurazone",
  "nitroimidazoles",
  "colistin",
  "crystal_violet",
]);

const BANNED_INPUT_REGEXES: Array<{ key: string; name: string; rx: RegExp }> = [
  { key: "chloramphenicol", name: "Chloramphenicol", rx: /chloramphenicol|chloram-?vet/i },
  {
    key: "aoz",
    name: "Nitrofurans",
    rx: /nitrofuran|furazolidone|furaltadone|nitrofurazone|aoz|amoz|ahd|sem/i,
  },
  { key: "malachite_green", name: "Malachite Green", rx: /malachite|crystal\s*violet/i },
  { key: "enrofloxacin", name: "Enrofloxacin", rx: /enrofloxacin|ciprofloxacin/i },
  {
    key: "nitroimidazoles",
    name: "Nitroimidazoles",
    rx: /metronidazole|dimetridazole|ronidazole|nitroimidazole/i,
  },
  { key: "colistin", name: "Colistin", rx: /\bcolistin\b/i },
];

const CAA_ORDER_CITATION =
  "CAA Order dated June 3, 2026 (S.O. 1158(E) & S.O. 4338(E) — 75 Prohibited Antimicrobials)";

function readAnalyteValue(
  extracted: ExtractedLotData,
  analytesMap: Partial<Record<CanonicalAnalyteKey, number>> | undefined,
  key: CanonicalAnalyteKey
): number {
  if (analytesMap) {
    for (const [k, v] of Object.entries(analytesMap)) {
      if (k === key && typeof v === "number") return v;
    }
  }
  const direct = extracted.labAnalytesUgKg.find((a) => a.key === key)?.measuredUgKg;
  if (typeof direct === "number") return direct;
  if (key === "nitrofurans") {
    return extracted.labAnalytesUgKg.find((a) => a.key === "aoz")?.measuredUgKg ?? 0;
  }
  if (key === "aoz") {
    return extracted.labAnalytesUgKg.find((a) => a.key === "nitrofurans")?.measuredUgKg ?? 0;
  }
  return 0;
}

/**
 * Agent 2: Pure Deterministic TypeScript Compliance & 4-Market Rule Evaluator (ZERO AI math).
 */
export function evaluateCompliance(
  extracted: ExtractedLotData,
  analytesMap?: Partial<Record<CanonicalAnalyteKey, number>>
): ComplianceEvaluationResult {
  const bannedFindings: BannedFindingRecord[] = [];

  for (const analyte of extracted.labAnalytesUgKg) {
    if (CAA_BANNED_SET.has(analyte.key) && analyte.measuredUgKg > 0) {
      bannedFindings.push({
        key: analyte.key,
        name: analyte.name,
        measuredUgKg: analyte.measuredUgKg,
        source: "lab",
      });
    }
  }

  for (const inp of extracted.inputsUsed) {
    for (const ban of BANNED_INPUT_REGEXES) {
      if (ban.rx.test(inp.name) && !bannedFindings.some((b) => b.key === ban.key)) {
        bannedFindings.push({
          key: ban.key,
          name: `${ban.name} (Doc 03 Input Log)`,
          measuredUgKg: 0,
          source: "input_log",
        });
      }
    }
  }

  const caaBannedDetected = bannedFindings.length > 0;
  const ephtMaxDays = rules.mpedaShaphari.ePhtMaxValidityDays; // 20 days
  const ephtIssueVerified =
    extracted.harvestDateVerified !== false &&
    extracted.ephtIssueDateVerified !== false &&
    (Boolean(extracted.ephtIssueDate?.trim()) || extracted.ePhtAgeDays >= 0);
  const ephtValid =
    ephtIssueVerified && extracted.ePhtAgeDays <= ephtMaxDays && extracted.ePhtAgeDays >= 0;
  const corePanelComplete = isCoreResiduePanelComplete(extracted);

  const capVal = readAnalyteValue(extracted, analytesMap, "chloramphenicol");
  const nitroVal = Math.max(
    readAnalyteValue(extracted, analytesMap, "nitrofurans"),
    readAnalyteValue(extracted, analytesMap, "aoz"),
    readAnalyteValue(extracted, analytesMap, "amoz"),
    readAnalyteValue(extracted, analytesMap, "ahd"),
    readAnalyteValue(extracted, analytesMap, "sem")
  );
  const mgVal = readAnalyteValue(extracted, analytesMap, "malachite_green");
  const otcVal = readAnalyteValue(extracted, analytesMap, "oxytetracycline");
  const enroVal = Math.max(
    readAnalyteValue(extracted, analytesMap, "enrofloxacin"),
    readAnalyteValue(extracted, analytesMap, "ciprofloxacin")
  );

  // Market specifications matching Part 3 statutory limits
  const marketConfigs: Array<{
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
  }> = [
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

  const evaluatedList: EvaluatedMarketDecision[] = marketConfigs.map((cfg) => {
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

    if (capVal > cfg.capLimit) {
      breaches.push({
        rule: cfg.capLimit === 0 ? "ZERO_TOLERANCE_CAP" : "EU_RPA_CAP_EXCEEDED",
        analyte: "Chloramphenicol",
        measured: capVal,
        limit: cfg.capLimit,
        citation: cfg.capCitation,
        reason: `Chloramphenicol ${capVal.toFixed(2)} µg/kg exceeds ${cfg.code} limit (${cfg.capLimit === 0 ? "0.00 ND" : `${cfg.capLimit.toFixed(2)} µg/kg`})`,
        isZeroTol: cfg.capLimit === 0,
        unit: "µg/kg",
      });
    }

    if (nitroVal > cfg.nitroLimit) {
      breaches.push({
        rule: cfg.nitroLimit === 0 ? "ZERO_TOLERANCE_NITROFURAN" : "EU_RPA_NITROFURAN_EXCEEDED",
        analyte: "Nitrofurans",
        measured: nitroVal,
        limit: cfg.nitroLimit,
        citation: cfg.nitroCitation,
        reason: `Nitrofurans ${nitroVal.toFixed(2)} µg/kg exceeds ${cfg.code} limit (${cfg.nitroLimit === 0 ? "0.00 ND" : `${cfg.nitroLimit.toFixed(2)} µg/kg`})`,
        isZeroTol: cfg.nitroLimit === 0,
        unit: "µg/kg",
      });
    }

    if (mgVal > cfg.mgLimit) {
      breaches.push({
        rule: cfg.mgLimit === 0 ? "ZERO_TOLERANCE_MG" : "EU_RPA_MG_EXCEEDED",
        analyte: "Malachite Green",
        measured: mgVal,
        limit: cfg.mgLimit,
        citation: cfg.mgCitation,
        reason: `Malachite Green ${mgVal.toFixed(2)} µg/kg exceeds ${cfg.code} limit (${cfg.mgLimit === 0 ? "0.00 ND" : `${cfg.mgLimit.toFixed(2)} µg/kg`})`,
        isZeroTol: cfg.mgLimit === 0,
        unit: "µg/kg",
      });
    }

    if (enroVal > 0) {
      breaches.push({
        rule: "CAA_BANNED_SUBSTANCE",
        analyte: "Fluoroquinolone",
        measured: enroVal,
        limit: 0,
        citation: CAA_ORDER_CITATION,
        reason: `Prohibited fluoroquinolone detected (${enroVal.toFixed(2)} µg/kg)`,
        isZeroTol: true,
        unit: "µg/kg",
      });
    }

    if (caaBannedDetected && breaches.length === 0) {
      const firstBan = bannedFindings[0];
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

    if (otcVal > cfg.otcLimit) {
      breaches.push({
        rule: "MRL_OTC_EXCEEDED",
        analyte: "Oxytetracycline",
        measured: otcVal,
        limit: cfg.otcLimit,
        citation: cfg.otcCitation,
        reason: `Oxytetracycline ${otcVal.toFixed(1)} µg/kg exceeds ${cfg.code} MRL (${cfg.otcLimit.toFixed(0)} µg/kg)`,
        isZeroTol: false,
        unit: "µg/kg",
      });
    }

    if (cfg.requiresEpht20d && !ephtValid) {
      const negativeAge = ephtIssueVerified && extracted.ePhtAgeDays < 0;
      breaches.push({
        rule: "EPHT_EXPIRED",
        analyte: "e-PHT Validity",
        measured: ephtIssueVerified ? extracted.ePhtAgeDays : 0,
        limit: ephtMaxDays,
        citation: "Commission Reg. (EU) 2023/411 & MPEDA SHAPHARI 20-Day Validity Cap",
        reason: !ephtIssueVerified
          ? extracted.harvestDateVerified === false && Boolean(extracted.ephtIssueDate?.trim())
            ? "Planned harvest date missing or unverified in Doc 05 — e-PHT window unverifiable"
            : extracted.harvestDateVerified === false
              ? "Planned harvest date (Doc 05) and e-PHT issue date (Doc 04) missing or unverified"
              : "MPEDA e-PHT issue date missing or unverified in Doc 04"
          : negativeAge
            ? `MPEDA e-PHT issue date follows planned harvest by ${Math.abs(extracted.ePhtAgeDays)}d (chronology conflict)`
            : `MPEDA e-PHT issued ${extracted.ePhtAgeDays}d before harvest (exceeds ${ephtMaxDays}d cap)`,
        isZeroTol: false,
        unit: "days",
      });
    }

    if (!corePanelComplete) {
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

    if (breaches.length > 0) {
      const primary = breaches[0];
      const measuredDisplay =
        primary.unit === "conflict"
          ? "Incomplete Panel"
          : primary.unit === "days"
            ? ephtIssueVerified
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
        !caaBannedDetected &&
        breaches.every((b) => b.rule === "MRL_OTC_EXCEEDED");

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
        extractedValueUgKg:
          isConflictCountCard || primary.unit === "days" ? undefined : primary.measured,
        thresholdValueUgKg:
          isConflictCountCard || primary.unit === "days" ? undefined : primary.limit,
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
            : {
                extractedValueUgKg: primary.measured,
                thresholdValueUgKg: primary.limit,
              }),
          thresholdBar: {
            analyte: primary.analyte,
            measuredValue: primary.measured,
            limitValue: primary.limit,
            unit: primary.unit,
            isZeroTolerance: primary.isZeroTol,
            unavailable:
              primary.unit === "conflict" ||
              (primary.unit === "days" && (!ephtIssueVerified || extracted.ePhtAgeDays < 0)),
          },
        },
      };
    }

    // Passing outcome
    const showOtc = otcVal > 0;
    const measuredDisplay = showOtc ? `${otcVal.toFixed(1)} µg/kg` : "0.00 µg/kg (ND)";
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
        ? `Oxytetracycline ${otcVal.toFixed(1)} µg/kg within FDA CP 7304.018 screening TTL (${cfg.otcLimit} µg/kg) — verify shrimp import tolerance`
        : `Oxytetracycline ${otcVal.toFixed(1)} µg/kg within ${cfg.code} MRL (${cfg.otcLimit} µg/kg)`
      : `Core CAA banned classes ND & ${cfg.code} limits met`;

    return {
      code: cfg.code,
      displayName: cfg.displayName,
      status: "PASS",
      failingRule: null,
      extractedValueUgKg: showOtc ? otcVal : 0,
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
        extractedValueUgKg: showOtc ? otcVal : 0,
        thresholdValueUgKg: showOtc ? cfg.otcLimit : cfg.capLimit,
        thresholdBar: {
          analyte: showOtc ? "Oxytetracycline" : "CAP Screen",
          measuredValue: showOtc ? otcVal : 0,
          limitValue: showOtc ? cfg.otcLimit : cfg.capLimit === 0 ? 0.3 : cfg.capLimit,
          unit: "µg/kg",
          isZeroTolerance: !showOtc && cfg.capLimit === 0,
        },
      },
    };
  });

  const marketRecord: Record<MarketCode, EvaluatedMarketDecision> = {
    USA: evaluatedList.find((m) => m.code === "USA")!,
    EU: evaluatedList.find((m) => m.code === "EU")!,
    Japan: evaluatedList.find((m) => m.code === "Japan")!,
    China: evaluatedList.find((m) => m.code === "China")!,
  };

  return {
    caaBannedDetected,
    bannedFindings,
    caaFailingRule: caaBannedDetected ? "CAA_BANNED_SUBSTANCE" : null,
    caaLegalCitation: CAA_ORDER_CITATION,
    ephtValid,
    ephtAgeDays: extracted.ePhtAgeDays,
    corePanelComplete,
    markets: marketRecord,
    marketCards: evaluatedList.map((m) => m.card),
  };
}
