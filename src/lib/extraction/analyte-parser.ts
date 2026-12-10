import {
  ALL_CANONICAL_ANALYTES,
  ANALYTE_SPECS,
  type CanonicalAnalyteKey,
} from "@/lib/extraction/analyte-specs";
import { normalizeExtractedText } from "@/lib/extraction/date-utils";
import { normalizeForDrugAndUnitMatching } from "@/lib/extraction/text-normalizer";

export type { CanonicalAnalyteKey };

interface AnalyteParseDetail {
  value: number;
  detected: boolean;
  raw: string;
}

/** Aggregated residue map, match flags, ambiguous readings, and unit-conversion notes returned by `parseAnalyteReadings`. */
export interface AnalyteParseOutput {
  analytes: Record<CanonicalAnalyteKey, number>;
  details: Record<CanonicalAnalyteKey, AnalyteParseDetail>;
  explicitlyPrintedKeys: Set<CanonicalAnalyteKey>;
  foundAnyExplicitReading: boolean;
  normalizationNotes: string[];
  ambiguousReadings?: Array<{ analyte: string; raw: string }>;
}

const UNIT_REGEX_SRC = "(?:(?:µ|μ|u)?g\\s*\\/\\s*kg|ppb|mg\\s*\\/\\s*kg|ppm|ng\\s*\\/\\s*kg|ppt)";
const LEADING_DELIMITER_RX = /^[\s:—–\-|\/.,]{1,16}/;
const METHOD_PAREN_RX =
  /^\((?:CAP|OTC|LMG|NF|ELISA|HPLC\s*-\s*FLD|HPLC|LC[\s\-]*MS\/MS|LC[\s\-]*MS|GC[\s\-]*MS\/MS|GC[\s\-]*MS|UPLC[\s\-]*MS\/MS|AOZ\s*[\/,&]\s*AMOZ\s*[\/,&]\s*AHD\s*[\/,&]\s*SEM|AOZ|AMOZ|AHD|SEM|3-amino-2-oxazolidinone|Leuco\s+Malachite\s+Green)\)/i;
const COLUMN_KEYWORD_RX =
  /^(?:LC[\s\-]*MS\/MS|LC[\s\-]*MS|GC[\s\-]*MS\/MS|GC[\s\-]*MS|ELISA|HPLC[\s\-]*FLD|HPLC|UPLC[\s\-]*MS\/MS|Detected|Positive|Measured|Result|Value|Concentration|Conc)/i;

/** Phrase pattern indicating an omnibus "Not Detected across all prohibited residues" statement. */
export const GLOBAL_ND_SUMMARY_RX =
  /\b(?:all\s+75\s+caa|all\s+prohibited|antibiotic\s+residues?|banned\s+(?:antibiotics|substances)|chloramphenicol[\s/&]+nitrofurans?)[^.\n]{0,80}\b(?:not\s+detected|nd|absent|nil|negative)\b/i;

function stripCrossColumnMethodPrefix(raw: string): string {
  let out = raw;
  for (let pass = 0; pass < 4; pass++) {
    const before = out;
    out = out.replace(LEADING_DELIMITER_RX, "");
    const strippedParen = out.replace(METHOD_PAREN_RX, "");
    const afterMethod = strippedParen !== out ? strippedParen : out.replace(COLUMN_KEYWORD_RX, "");
    out = afterMethod !== out ? afterMethod : out.replace(/^[()]{1,4}/, "");
    out = out.replace(LEADING_DELIMITER_RX, "");
    if (out === before) break;
  }
  return out.trim();
}

const ND_RESULT_RX = new RegExp(
  `^(?:Not\\s+Detected\\b|N\\.?\\s*D\\.(?!\\w)|ND\\b|Absent\\b|Nil\\b|Negative\\b|BQL\\b|BLQ\\b|<\\s*(?:LOD|LOQ|\\d+(?:\\.\\d+)?(?:\\s*${UNIT_REGEX_SRC})?))`,
  "i"
);
function convertToUgKg(
  value: number,
  rawUnit: string | undefined
): { valueUgKg: number; convertedNote?: string } {
  if (!rawUnit) return { valueUgKg: value };
  const u = rawUnit.toLowerCase().replace(/\s+/g, "");
  if (u === "mg/kg" || u === "ppm" || u === "mg/l") {
    const ug = Number((value * 1000).toPrecision(12));
    return { valueUgKg: ug, convertedNote: `${value} ${rawUnit} -> ${Number(ug.toPrecision(6))} µg/kg` };
  }
  if (u === "ng/kg" || u === "ppt") {
    const ug = Number((value / 1000).toPrecision(12));
    return { valueUgKg: ug, convertedNote: `${value} ${rawUnit} -> ${Number(ug.toPrecision(6))} µg/kg` };
  }
  return { valueUgKg: value };
}

const NUMERIC_RESULT_RX = new RegExp(`^(\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\s*(${UNIT_REGEX_SRC})`, "i");
const AMBIGUOUS_QUALIFIER_RX =
  /^(?:BDL\b|below\s+detection\s+limit\b|trace\s+detected\b|trace\b|inconclusive\b|pending\b|tntc\b|<\s*(?:MRL|RL)\b|present\s*\(unquantified\)|~\s*\d)/i;

function buildOutputBundle(
  valMap: Map<CanonicalAnalyteKey, number>,
  detailMap: Map<CanonicalAnalyteKey, AnalyteParseDetail>
): {
  analytes: Record<CanonicalAnalyteKey, number>;
  details: Record<CanonicalAnalyteKey, AnalyteParseDetail>;
} {
  const analytes = Object.fromEntries(ALL_CANONICAL_ANALYTES.map((k) => [k, valMap.get(k) ?? 0])) as Record<
    CanonicalAnalyteKey,
    number
  >;
  const details = Object.fromEntries(
    ALL_CANONICAL_ANALYTES.map((k) => [k, detailMap.get(k) ?? { value: 0, detected: false, raw: "MISSING" }])
  ) as Record<CanonicalAnalyteKey, AnalyteParseDetail>;
  return { analytes, details };
}

const REMARK_CANON_RULES: ReadonlyArray<[RegExp, CanonicalAnalyteKey]> = [
  [/chloramphenicol/, "chloramphenicol"],
  [/thiamphenicol/, "thiamphenicol"],
  [/^aoz$/, "aoz"],
  [/^amoz$/, "amoz"],
  [/^ahd$/, "ahd"],
  [/^sem$/, "sem"],
  [/^dnsh$/, "dnsh"],
  [/nitrofuran/, "nitrofurans"],
  [/malachite/, "malachite_green"],
  [/oxytetracycline/, "oxytetracycline"],
  [/enrofloxacin/, "enrofloxacin"],
  [/ciprofloxacin/, "ciprofloxacin"],
];

function mapRemarkAnalyteKey(rawName: string): CanonicalAnalyteKey | null {
  const lower = rawName.toLowerCase();
  return REMARK_CANON_RULES.find(([rx]) => rx.test(lower))?.[1] ?? null;
}

interface NdMatchContext {
  specKey: CanonicalAnalyteKey;
  matchedLabel: string;
  resultWindow: string;
  ndRaw: string;
  detailMap: Map<CanonicalAnalyteKey, AnalyteParseDetail>;
  explicitlyPrintedKeys: Set<CanonicalAnalyteKey>;
}

function recordNdAnalyteMatch(ctx: NdMatchContext): void {
  const { specKey, matchedLabel, resultWindow, ndRaw, detailMap, explicitlyPrintedKeys } = ctx;
  explicitlyPrintedKeys.add(specKey);
  const curDetail = detailMap.get(specKey);
  if (curDetail && !curDetail.detected && curDetail.raw === "MISSING") {
    detailMap.set(specKey, { value: 0, detected: false, raw: ndRaw });
  }
  if (specKey !== "nitrofurans") return;

  const immediateParen = /^\s*\(([^)\n]{1,36})\)/.exec(resultWindow);
  const matchedHeader = `${matchedLabel} ${immediateParen?.[1] ?? ""}`.toLowerCase();
  for (const subKey of ["aoz", "amoz", "ahd", "sem"] as const) {
    if (matchedHeader.includes(subKey) && !detailMap.get(subKey)?.detected) {
      explicitlyPrintedKeys.add(subKey);
      detailMap.set(subKey, { value: 0, detected: false, raw: ndRaw });
    }
  }
}

interface AnalyteHitContext {
  spec: (typeof ANALYTE_SPECS)[number];
  flatText: string;
  match: RegExpMatchArray;
  valMap: Map<CanonicalAnalyteKey, number>;
  detailMap: Map<CanonicalAnalyteKey, AnalyteParseDetail>;
  explicitlyPrintedKeys: Set<CanonicalAnalyteKey>;
  normalizationNotes: string[];
  ambiguousReadings: Array<{ analyte: string; raw: string }>;
}

function processSingleAnalyteHit(ctx: AnalyteHitContext): void {
  const {
    spec,
    flatText,
    match,
    valMap,
    detailMap,
    explicitlyPrintedKeys,
    normalizationNotes,
    ambiguousReadings,
  } = ctx;
  if (match.index === undefined) return;
  const tailSlice = flatText.slice(match.index + match[0].length, match.index + match[0].length + 110);
  const tailAmbMatch = stripCrossColumnMethodPrefix(tailSlice).match(AMBIGUOUS_QUALIFIER_RX);
  if (tailAmbMatch) {
    ambiguousReadings.push({ analyte: spec.label, raw: tailAmbMatch[0].trim() });
    return;
  }

  const limitCut = tailSlice.match(/\b(?:EU\s*RPA|Limit|MRL|Threshold|Regulatory)\b/i);
  const resultWindow = limitCut?.index && limitCut.index > 0 ? tailSlice.slice(0, limitCut.index) : tailSlice;
  const methodTrimmed = stripCrossColumnMethodPrefix(resultWindow);
  if (resultWindow.length - methodTrimmed.length > 52) return;

  const ndMatch = methodTrimmed.match(ND_RESULT_RX);
  if (ndMatch) {
    recordNdAnalyteMatch({
      specKey: spec.key,
      matchedLabel: match[0],
      resultWindow,
      ndRaw: ndMatch[0].trim(),
      detailMap,
      explicitlyPrintedKeys,
    });
    return;
  }

  const numMatch = methodTrimmed.match(NUMERIC_RESULT_RX);
  if (!numMatch?.[1]) return;
  const rawVal = Number(numMatch[1]);
  if (!Number.isFinite(rawVal)) return;
  const { valueUgKg, convertedNote } = convertToUgKg(rawVal, numMatch[2]);
  if (valueUgKg >= (valMap.get(spec.key) ?? 0)) {
    valMap.set(spec.key, valueUgKg);
    detailMap.set(spec.key, { value: valueUgKg, detected: valueUgKg > 0, raw: numMatch[0].trim() });
  }
  explicitlyPrintedKeys.add(spec.key);
  if (convertedNote) normalizationNotes.push(`${spec.label}: ${convertedNote}`);
}

const REMARK_ANALYTES_SRC =
  "chloramphenicol|thiamphenicol|aoz|amoz|ahd|sem|dnsh|nitrofurans?|malachite\\s*green|oxytetracycline|enrofloxacin|ciprofloxacin";

function applyRemarkDetections(
  flatText: string,
  valMap: Map<CanonicalAnalyteKey, number>,
  detailMap: Map<CanonicalAnalyteKey, AnalyteParseDetail>,
  explicitlyPrintedKeys: Set<CanonicalAnalyteKey>
): void {
  const remarkRegex = new RegExp(
    `detected\\s+(${REMARK_ANALYTES_SRC})\\s+(?:at|level|of)?\\s*(\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\s*(${UNIT_REGEX_SRC})?`,
    "gi"
  );
  for (const rm of flatText.matchAll(remarkRegex)) {
    const rawNum = Number(rm[2]);
    const canonKey = Number.isFinite(rawNum) && rm[1] ? mapRemarkAnalyteKey(rm[1]) : null;
    if (!canonKey) continue;
    const { valueUgKg } = convertToUgKg(rawNum, rm[3]);
    if (valueUgKg >= (valMap.get(canonKey) ?? 0)) {
      valMap.set(canonKey, valueUgKg);
      detailMap.set(canonKey, { value: valueUgKg, detected: valueUgKg > 0, raw: rm[0] });
    }
    explicitlyPrintedKeys.add(canonKey);
  }
}

function promoteNitroMetaboliteMax(
  valMap: Map<CanonicalAnalyteKey, number>,
  detailMap: Map<CanonicalAnalyteKey, AnalyteParseDetail>,
  explicitlyPrintedKeys: Set<CanonicalAnalyteKey>
): void {
  const maxNitroMetabolite = Math.max(
    ...(["nitrofurans", "aoz", "amoz", "ahd", "sem", "dnsh"] as const).map((k) => valMap.get(k) ?? 0)
  );
  if (maxNitroMetabolite > (valMap.get("nitrofurans") ?? 0)) {
    valMap.set("nitrofurans", maxNitroMetabolite);
    detailMap.set("nitrofurans", {
      value: maxNitroMetabolite,
      detected: maxNitroMetabolite > 0,
      raw: `${maxNitroMetabolite} µg/kg`,
    });
  }
  if (explicitlyPrintedKeys.has("nitrofurans") && detailMap.get("nitrofurans")?.raw === "MISSING") {
    detailMap.set("nitrofurans", { value: maxNitroMetabolite, detected: maxNitroMetabolite > 0, raw: "ND" });
  }
}

function applyGlobalNdSummaryFallback(
  flatText: string,
  detailMap: Map<CanonicalAnalyteKey, AnalyteParseDetail>,
  explicitlyPrintedKeys: Set<CanonicalAnalyteKey>
): void {
  if (explicitlyPrintedKeys.size > 0 || !GLOBAL_ND_SUMMARY_RX.test(flatText)) return;
  for (const k of [
    "chloramphenicol",
    "nitrofurans",
    "aoz",
    "amoz",
    "ahd",
    "sem",
    "malachite_green",
  ] as const) {
    explicitlyPrintedKeys.add(k);
    detailMap.set(k, { value: 0, detected: false, raw: "ND" });
  }
}

/**
 * Extracts residue readings resiliently across single-line and multi-line ReportLab table layouts
 * where method columns (`LC-MS/MS`) sit between analyte names and numeric/`ND` values.
 */
export function parseAnalyteReadings(rawText: string): AnalyteParseOutput {
  const valMap = new Map<CanonicalAnalyteKey, number>(ALL_CANONICAL_ANALYTES.map((k) => [k, 0]));
  const detailMap = new Map<CanonicalAnalyteKey, AnalyteParseDetail>(
    ALL_CANONICAL_ANALYTES.map((k) => [k, { value: 0, detected: false, raw: "MISSING" }])
  );
  const explicitlyPrintedKeys = new Set<CanonicalAnalyteKey>();
  const normalizationNotes: string[] = [];
  const ambiguousReadings: Array<{ analyte: string; raw: string }> = [];

  if (!rawText || rawText.trim().length === 0) {
    return {
      ...buildOutputBundle(valMap, detailMap),
      explicitlyPrintedKeys,
      foundAnyExplicitReading: false,
      normalizationNotes,
      ambiguousReadings,
    };
  }

  const { flatText } = normalizeExtractedText(normalizeForDrugAndUnitMatching(rawText));
  for (const spec of ANALYTE_SPECS) {
    for (const match of flatText.matchAll(spec.pattern)) {
      processSingleAnalyteHit({
        spec,
        flatText,
        match,
        valMap,
        detailMap,
        explicitlyPrintedKeys,
        normalizationNotes,
        ambiguousReadings,
      });
    }
  }
  applyRemarkDetections(flatText, valMap, detailMap, explicitlyPrintedKeys);
  promoteNitroMetaboliteMax(valMap, detailMap, explicitlyPrintedKeys);
  applyGlobalNdSummaryFallback(flatText, detailMap, explicitlyPrintedKeys);

  return {
    ...buildOutputBundle(valMap, detailMap),
    explicitlyPrintedKeys,
    foundAnyExplicitReading: explicitlyPrintedKeys.size > 0,
    normalizationNotes,
    ambiguousReadings,
  };
}
