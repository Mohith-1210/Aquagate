/** @module compliance — Pure deterministic CAA 75-ban screening, 4-market MRL rules, FDA cache, SHAPHARI & Safe Harvest math. */
import { CAA_BANNED_ANALYTE_KEYS, CAA_BANNED_INPUT_SPECS } from "@/lib/compliance/caa-ban-registry";
import { normalizeForDrugAndUnitMatching } from "@/lib/extraction/text-normalizer";
import { REGULATORY_TIMING } from "@/lib/compliance/substance-registry";
import type { CanonicalAnalyteKey } from "@/lib/extraction/deterministic-parser";
import {
  CAA_ORDER_CITATION,
  MARKET_THRESHOLD_SPECS,
  evaluateSingleMarketRule,
  type BannedFindingRecord,
  type EvaluatedMarketDecision,
  type MarketCode,
} from "@/lib/compliance/market-rules";
import type { ExtractedLotData, MarketVerdictCard } from "@/types/audit";

export type { MarketCode };

/** Structured deterministic evaluation output covering CAA zero-tolerance bans and 4-market MRLs. */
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
  if (key === "nitrofurans") return extracted.labAnalytesUgKg.find((a) => a.key === "aoz")?.measuredUgKg ?? 0;
  if (key === "aoz") return extracted.labAnalytesUgKg.find((a) => a.key === "nitrofurans")?.measuredUgKg ?? 0;
  return 0;
}

function collectBannedFindings(extracted: ExtractedLotData): BannedFindingRecord[] {
  const bannedFindings: BannedFindingRecord[] = [];
  for (const analyte of extracted.labAnalytesUgKg) {
    if (CAA_BANNED_ANALYTE_KEYS.has(analyte.key) && analyte.measuredUgKg > 0) {
      bannedFindings.push({
        key: analyte.key,
        name: analyte.name,
        measuredUgKg: analyte.measuredUgKg,
        source: "lab",
      });
    }
  }
  for (const inp of extracted.inputsUsed) {
    const normalizedInputName = normalizeForDrugAndUnitMatching(inp.name);
    for (const ban of CAA_BANNED_INPUT_SPECS) {
      if (ban.rx.test(normalizedInputName) && !bannedFindings.some((b) => b.key === ban.key)) {
        bannedFindings.push({
          key: ban.key,
          name: `${ban.name} (Doc 03 Input Log)`,
          measuredUgKg: 0,
          source: "input_log",
        });
      }
    }
  }
  return bannedFindings;
}

function readMaxAnalyteGroup(
  extracted: ExtractedLotData,
  analytesMap: Partial<Record<CanonicalAnalyteKey, number>> | undefined,
  keys: ReadonlyArray<CanonicalAnalyteKey>
): number {
  return Math.max(...keys.map((key) => readAnalyteValue(extracted, analytesMap, key)));
}

const NITROFURAN_KEYS: ReadonlyArray<CanonicalAnalyteKey> = [
  "nitrofurans",
  "aoz",
  "amoz",
  "ahd",
  "sem",
  "dnsh",
];
const FLUOROQUINOLONE_KEYS: ReadonlyArray<CanonicalAnalyteKey> = [
  "enrofloxacin",
  "ciprofloxacin",
  "sarafloxacin",
  "norfloxacin",
  "ofloxacin",
  "oxolinic_acid",
  "flumequine",
];

/**
 * Agent 2: Pure Deterministic TypeScript Compliance & 4-Market Rule Evaluator (ZERO AI math).
 */
export function evaluateCompliance(
  extracted: ExtractedLotData,
  analytesMap?: Partial<Record<CanonicalAnalyteKey, number>>
): ComplianceEvaluationResult {
  const bannedFindings = collectBannedFindings(extracted);
  const caaBannedDetected = bannedFindings.length > 0;
  const ephtMaxDays = REGULATORY_TIMING.ephtMaxValidityDays;
  const ephtIssueVerified =
    extracted.harvestDateVerified !== false &&
    extracted.ephtIssueDateVerified !== false &&
    (Boolean(extracted.ephtIssueDate?.trim()) || extracted.ePhtAgeDays >= 0);
  const ephtValid = ephtIssueVerified && extracted.ePhtAgeDays <= ephtMaxDays && extracted.ePhtAgeDays >= 0;
  const corePanelComplete = isCoreResiduePanelComplete(extracted);

  const evaluatedList = MARKET_THRESHOLD_SPECS.map((cfg) =>
    evaluateSingleMarketRule(cfg, {
      capVal: readAnalyteValue(extracted, analytesMap, "chloramphenicol"),
      nitroVal: readMaxAnalyteGroup(extracted, analytesMap, NITROFURAN_KEYS),
      mgVal: readAnalyteValue(extracted, analytesMap, "malachite_green"),
      enroVal: readMaxAnalyteGroup(extracted, analytesMap, FLUOROQUINOLONE_KEYS),
      otcVal: readAnalyteValue(extracted, analytesMap, "oxytetracycline"),
      caaBannedDetected,
      bannedFindings,
      ephtValid,
      ephtIssueVerified,
      ephtAgeDays: extracted.ePhtAgeDays,
      ephtMaxDays,
      harvestDateVerified: extracted.harvestDateVerified !== false,
      hasEphtIssueStr: Boolean(extracted.ephtIssueDate?.trim()),
      corePanelComplete,
    })
  );

  const pickMarket = (code: MarketCode): EvaluatedMarketDecision => {
    const found = evaluatedList.find((m) => m.code === code);
    if (!found) throw new Error(`Missing market rule specification for ${code}`);
    return found;
  };

  return {
    caaBannedDetected,
    bannedFindings,
    caaFailingRule: caaBannedDetected ? "CAA_BANNED_SUBSTANCE" : null,
    caaLegalCitation: CAA_ORDER_CITATION,
    ephtValid,
    ephtAgeDays: extracted.ePhtAgeDays,
    corePanelComplete,
    markets: {
      USA: pickMarket("USA"),
      EU: pickMarket("EU"),
      Japan: pickMarket("Japan"),
      China: pickMarket("China"),
    },
    marketCards: evaluatedList.map((m) => m.card),
  };
}
