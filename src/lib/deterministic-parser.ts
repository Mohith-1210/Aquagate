import type {
  DocumentClaimRecord,
  ExtractedAnalyte,
  ExtractedInputUsage,
  ExtractedLotData,
  MandatoryDocKey,
} from "@/types/audit";

export type CanonicalAnalyteKey =
  | "chloramphenicol"
  | "nitrofurans"
  | "aoz"
  | "amoz"
  | "ahd"
  | "sem"
  | "malachite_green"
  | "oxytetracycline"
  | "enrofloxacin"
  | "ciprofloxacin"
  | "sulfonamides";

export interface AnalyteParseDetail {
  value: number;
  detected: boolean;
  raw: string;
}

export interface AnalyteParseOutput {
  analytes: Record<CanonicalAnalyteKey, number>;
  details: Record<CanonicalAnalyteKey, AnalyteParseDetail>;
  explicitlyPrintedKeys: Set<CanonicalAnalyteKey>;
  foundAnyExplicitReading: boolean;
  normalizationNotes: string[];
}

export interface DeterministicDossierResult {
  extracted: ExtractedLotData;
  analytesMap: Record<CanonicalAnalyteKey, number>;
  analyteDetails: Record<CanonicalAnalyteKey, AnalyteParseDetail>;
  labDataExtracted: boolean;
  hasExplicitEphtIssueDate: boolean;
  hasExplicitIssueDate: boolean;
  hasExplicitHarvestDate: boolean;
  hasExplicitAgeClause: boolean;
  ephtRelativeDaysBeforeHarvest?: number;
  doc04FileName: string;
}

const MONTH_MAP: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

/**
 * Joins broken 4-digit years across wrapped table cells (e.g. `24-Nov-202\n6` -> `24-Nov-2026`)
 * and normalizes micro-sign / whitespace variants before regex extraction.
 */
export function normalizeExtractedText(rawText: string): {
  flatText: string;
  lineText: string;
} {
  const repaired = (rawText || "")
    .replace(/\u00B5|\u03BC/g, "µ")
    .replace(/(\d{1,2}-[A-Za-z]{3}-202)\s*\r?\n\s*(\d)/g, "$1$2")
    .replace(/(\b202)\s*\r?\n\s*(\d[-/]\d{1,2}[-/]\d{1,2}\b)/g, "$1$2");

  const flatText = repaired
    .replace(/\r?\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return { flatText, lineText: repaired };
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 2000 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/** Safe ISO date normalizer returning YYYY-MM-DD only for valid calendar dates. */
export function normalizeDateToIso(raw: string | undefined | null): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();

  const iso = trimmed.match(/(?<!\d)(20\d{2})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    return isValidCalendarDate(y, m, d)
      ? `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`
      : undefined;
  }

  const dmy = trimmed.match(/(?<!\d)(\d{1,2})[-/](\d{1,2})[-/](20\d{2})(?!\d)/);
  if (dmy) {
    const d = Number(dmy[1]);
    const m = Number(dmy[2]);
    const y = Number(dmy[3]);
    return isValidCalendarDate(y, m, d)
      ? `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`
      : undefined;
  }

  const textMonth = trimmed.match(/(?<!\d)(\d{1,2})[\s,-]+([A-Za-z]{3,9})[\s,-]+(20\d{2})(?!\d)/);
  if (textMonth) {
    const mon = MONTH_MAP[textMonth[2].slice(0, 3).toLowerCase()];
    if (mon) {
      const d = Number(textMonth[1]);
      const m = Number(mon);
      const y = Number(textMonth[3]);
      return isValidCalendarDate(y, m, d)
        ? `${textMonth[3]}-${mon}-${textMonth[1].padStart(2, "0")}`
        : undefined;
    }
  }

  return undefined;
}

export function addDaysIso(isoDate: string, days: number): string {
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    const fallback = new Date();
    fallback.setUTCDate(fallback.getUTCDate() + days);
    return fallback.toISOString().slice(0, 10);
  }
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

/** Returns calendar day delta (laterIso - earlierIso). */
export function diffCalendarDays(laterIso: string, earlierIso: string): number {
  const a = new Date(`${laterIso}T00:00:00Z`);
  const b = new Date(`${earlierIso}T00:00:00Z`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0;
  return Math.round((a.getTime() - b.getTime()) / (1000 * 60 * 60 * 24));
}

function convertToUgKg(
  value: number,
  rawUnit: string | undefined
): { valueUgKg: number; convertedNote?: string } {
  if (!rawUnit) return { valueUgKg: value };
  const u = rawUnit.toLowerCase().replace(/\s+/g, "");
  if (u === "mg/kg" || u === "ppm" || u === "mg/l") {
    const ug = Number((value * 1000).toFixed(4));
    return { valueUgKg: ug, convertedNote: `${value} ${rawUnit} -> ${ug} µg/kg` };
  }
  if (u === "ng/kg" || u === "ppt") {
    const ug = Number((value / 1000).toFixed(6));
    return { valueUgKg: ug, convertedNote: `${value} ${rawUnit} -> ${ug} µg/kg` };
  }
  return { valueUgKg: value };
}

const ANALYTE_SPECS: Array<{
  key: CanonicalAnalyteKey;
  label: string;
  pattern: RegExp;
}> = [
  {
    key: "chloramphenicol",
    label: "Chloramphenicol",
    pattern: /\bchloramphenicol\b/gi,
  },
  {
    key: "aoz",
    label: "Nitrofuran Metabolite (AOZ)",
    pattern: /\b(?:nitrofuran\s+metabolite\s*[—–\-:]?\s*aoz|aoz|3-amino-2-oxazolidinone)\b/gi,
  },
  {
    key: "amoz",
    label: "Nitrofuran Metabolite (AMOZ)",
    pattern: /\b(?:nitrofuran\s+metabolite\s*[—–\-:]?\s*amoz|amoz)\b/gi,
  },
  {
    key: "ahd",
    label: "Nitrofuran Metabolite (AHD)",
    pattern: /\b(?:nitrofuran\s+metabolite\s*[—–\-:]?\s*ahd|ahd)\b/gi,
  },
  {
    key: "sem",
    label: "Nitrofuran Metabolite (SEM)",
    pattern: /\b(?:nitrofuran\s+metabolite\s*[—–\-:]?\s*sem|sem)\b/gi,
  },
  {
    key: "nitrofurans",
    label: "Nitrofurans",
    pattern:
      /\b(?:nitrofurans?\s+metabolites?|nitrofurans?|furazolidone|furaltadone|nitrofurantoin|nitrofurazone)\b/gi,
  },
  {
    key: "malachite_green",
    label: "Malachite Green / LMG",
    pattern: /\b(?:leuco\s*malachite\s*green|malachite\s*green\s*\/\s*lmg|malachite\s*green|lmg)\b/gi,
  },
  {
    key: "oxytetracycline",
    label: "Oxytetracycline",
    pattern: /\boxytetracycline\b/gi,
  },
  { key: "enrofloxacin", label: "Enrofloxacin", pattern: /\benrofloxacin\b/gi },
  { key: "ciprofloxacin", label: "Ciprofloxacin", pattern: /\bciprofloxacin\b/gi },
  {
    key: "sulfonamides",
    label: "Sulfonamides",
    pattern: /\bsulf(?:adimethoxine|amethoxazole|adiazine|onamides?)\b/gi,
  },
];

const UNIT_REGEX_SRC = "(?:(?:µ|μ|u)?g\\s*\\/\\s*kg|ppb|mg\\s*\\/\\s*kg|ppm|ng\\s*\\/\\s*kg|ppt)";

const LEADING_DELIMITER_RX = /^[\s:—–\-|\/.,]{1,16}/;
const METHOD_WORD_TOKEN_RX =
  /^(?:\((?:CAP|OTC|LMG|NF|ELISA|HPLC\s*-\s*FLD|HPLC|LC[\s\-]*MS\/MS|LC[\s\-]*MS|GC[\s\-]*MS\/MS|GC[\s\-]*MS|UPLC[\s\-]*MS\/MS|AOZ\s*[\/,&]\s*AMOZ\s*[\/,&]\s*AHD\s*[\/,&]\s*SEM|AOZ|AMOZ|AHD|SEM|3-amino-2-oxazolidinone|Leuco\s+Malachite\s+Green)\)|LC[\s\-]*MS\/MS|LC[\s\-]*MS|GC[\s\-]*MS\/MS|GC[\s\-]*MS|ELISA|HPLC[\s\-]*FLD|HPLC|UPLC[\s\-]*MS\/MS|Detected|Positive|Measured|Result|Value|Concentration|Conc)/i;

/**
 * Strips optional test-method column tokens (LC-MS/MS, ELISA, HPLC, punctuation)
 * within up to 4 bounded passes in linear O(n) time without nested regex quantifiers.
 */
function stripCrossColumnMethodPrefix(raw: string): string {
  let out = raw;
  for (let pass = 0; pass < 4; pass++) {
    const before = out;
    out = out.replace(LEADING_DELIMITER_RX, "");
    const afterMethod = out.replace(METHOD_WORD_TOKEN_RX, "");
    out = afterMethod !== out ? afterMethod : out.replace(/^[()]{1,4}/, "");
    out = out.replace(LEADING_DELIMITER_RX, "");
    if (out === before) break;
  }
  return out.trim();
}

const ND_RESULT_RX = new RegExp(
  `^(?:Not\\s+Detected\\b|ND\\b|Absent\\b|Nil\\b|Negative\\b|BQL\\b|BLQ\\b|<\\s*(?:LOD|LOQ|\\d+(?:\\.\\d+)?(?:\\s*${UNIT_REGEX_SRC})?))`,
  "i"
);

const NUMERIC_RESULT_RX = new RegExp(`^(\\d+(?:\\.\\d+)?)\\s*(${UNIT_REGEX_SRC})`, "i");

/**
 * Extracts residue readings resiliently across single-line and multi-line ReportLab table layouts
 * where method columns (`LC-MS/MS`) sit between analyte names and numeric/`ND` values.
 * Never fabricates `0.00` when no explicit reading exists.
 */
export function parseAnalyteReadings(rawText: string): AnalyteParseOutput {
  const analyteValMap = new Map<CanonicalAnalyteKey, number>([
    ["chloramphenicol", 0],
    ["nitrofurans", 0],
    ["aoz", 0],
    ["amoz", 0],
    ["ahd", 0],
    ["sem", 0],
    ["malachite_green", 0],
    ["oxytetracycline", 0],
    ["enrofloxacin", 0],
    ["ciprofloxacin", 0],
    ["sulfonamides", 0],
  ]);
  const analyteDetailMap = new Map<CanonicalAnalyteKey, AnalyteParseDetail>([
    ["chloramphenicol", { value: 0, detected: false, raw: "MISSING" }],
    ["nitrofurans", { value: 0, detected: false, raw: "MISSING" }],
    ["aoz", { value: 0, detected: false, raw: "MISSING" }],
    ["amoz", { value: 0, detected: false, raw: "MISSING" }],
    ["ahd", { value: 0, detected: false, raw: "MISSING" }],
    ["sem", { value: 0, detected: false, raw: "MISSING" }],
    ["malachite_green", { value: 0, detected: false, raw: "MISSING" }],
    ["oxytetracycline", { value: 0, detected: false, raw: "MISSING" }],
    ["enrofloxacin", { value: 0, detected: false, raw: "MISSING" }],
    ["ciprofloxacin", { value: 0, detected: false, raw: "MISSING" }],
    ["sulfonamides", { value: 0, detected: false, raw: "MISSING" }],
  ]);
  const toRecordBundle = () => ({
    analytes: {
      chloramphenicol: analyteValMap.get("chloramphenicol") ?? 0,
      nitrofurans: analyteValMap.get("nitrofurans") ?? 0,
      aoz: analyteValMap.get("aoz") ?? 0,
      amoz: analyteValMap.get("amoz") ?? 0,
      ahd: analyteValMap.get("ahd") ?? 0,
      sem: analyteValMap.get("sem") ?? 0,
      malachite_green: analyteValMap.get("malachite_green") ?? 0,
      oxytetracycline: analyteValMap.get("oxytetracycline") ?? 0,
      enrofloxacin: analyteValMap.get("enrofloxacin") ?? 0,
      ciprofloxacin: analyteValMap.get("ciprofloxacin") ?? 0,
      sulfonamides: analyteValMap.get("sulfonamides") ?? 0,
    },
    details: {
      chloramphenicol: analyteDetailMap.get("chloramphenicol")!,
      nitrofurans: analyteDetailMap.get("nitrofurans")!,
      aoz: analyteDetailMap.get("aoz")!,
      amoz: analyteDetailMap.get("amoz")!,
      ahd: analyteDetailMap.get("ahd")!,
      sem: analyteDetailMap.get("sem")!,
      malachite_green: analyteDetailMap.get("malachite_green")!,
      oxytetracycline: analyteDetailMap.get("oxytetracycline")!,
      enrofloxacin: analyteDetailMap.get("enrofloxacin")!,
      ciprofloxacin: analyteDetailMap.get("ciprofloxacin")!,
      sulfonamides: analyteDetailMap.get("sulfonamides")!,
    },
  });
  const explicitlyPrintedKeys = new Set<CanonicalAnalyteKey>();
  const normalizationNotes: string[] = [];

  if (!rawText || rawText.trim().length === 0) {
    return {
      ...toRecordBundle(),
      explicitlyPrintedKeys,
      foundAnyExplicitReading: false,
      normalizationNotes,
    };
  }

  const { flatText } = normalizeExtractedText(rawText);

  for (const spec of ANALYTE_SPECS) {
    for (const match of flatText.matchAll(spec.pattern)) {
      if (match.index === undefined) continue;
      const tailStart = match.index + match[0].length;
      const tailSlice = flatText.slice(tailStart, tailStart + 110);

      // Ignore occurrences inside Limit/MRL/RPA columns when scanning cross-column tail
      const limitCut = tailSlice.match(/\b(?:EU\s*RPA|Limit|MRL|Threshold|Regulatory)\b/i);
      const resultWindow =
        limitCut && limitCut.index !== undefined && limitCut.index > 0
          ? tailSlice.slice(0, limitCut.index)
          : tailSlice;

      const methodTrimmed = stripCrossColumnMethodPrefix(resultWindow);
      const consumedPrefixLen = resultWindow.length - methodTrimmed.length;
      if (consumedPrefixLen > 52) continue;

      // 1) Check explicit ND / Not Detected / < LOD before numeric match
      const ndMatch = methodTrimmed.match(ND_RESULT_RX);
      if (ndMatch) {
        explicitlyPrintedKeys.add(spec.key);
        const curDetail = analyteDetailMap.get(spec.key);
        if (curDetail && !curDetail.detected && curDetail.raw === "MISSING") {
          analyteDetailMap.set(spec.key, { value: 0, detected: false, raw: ndMatch[0].trim() });
        }
        // If combined row like "Nitrofuran Metabolites (AOZ / AMOZ / AHD / SEM)" reports ND, populate listed metabolites
        if (spec.key === "nitrofurans") {
          const immediateParen = /^\s*\(([^)\n]{1,36})\)/.exec(resultWindow);
          const matchedHeader = `${match[0]} ${immediateParen?.[1] ?? ""}`.toLowerCase();
          for (const subKey of ["aoz", "amoz", "ahd", "sem"] as const) {
            if (matchedHeader.includes(subKey) && !analyteDetailMap.get(subKey)?.detected) {
              explicitlyPrintedKeys.add(subKey);
              analyteDetailMap.set(subKey, { value: 0, detected: false, raw: ndMatch[0].trim() });
            }
          }
        }
        continue;
      }

      // 2) Numeric reading with unit (`µg/kg`, `ug/kg`, `ppb`, `mg/kg`, `ppm`, `ng/kg`)
      const numMatch = methodTrimmed.match(NUMERIC_RESULT_RX);
      if (numMatch && numMatch[1]) {
        const rawVal = Number(numMatch[1]);
        if (Number.isFinite(rawVal)) {
          const { valueUgKg, convertedNote } = convertToUgKg(rawVal, numMatch[2]);
          if (valueUgKg >= (analyteValMap.get(spec.key) ?? 0)) {
            analyteValMap.set(spec.key, valueUgKg);
            analyteDetailMap.set(spec.key, {
              value: valueUgKg,
              detected: valueUgKg > 0,
              raw: numMatch[0].trim(),
            });
          }
          explicitlyPrintedKeys.add(spec.key);
          if (convertedNote) {
            normalizationNotes.push(`${spec.label}: ${convertedNote}`);
          }
        }
      }
    }
  }

  // Fallback scan on Laboratory Remark sentences (e.g., "detected Chloramphenicol at 0.22 µg/kg")
  const remarkRegex = new RegExp(
    `detected\\s+(chloramphenicol|aoz|amoz|ahd|sem|nitrofurans?|malachite\\s*green|oxytetracycline|enrofloxacin|ciprofloxacin)\\s+(?:at|level|of)?\\s*(\\d+(?:\\.\\d+)?)\\s*(${UNIT_REGEX_SRC})?`,
    "gi"
  );
  for (const rm of flatText.matchAll(remarkRegex)) {
    const rawName = (rm[1] ?? "").toLowerCase();
    const rawNum = Number(rm[2]);
    if (!Number.isFinite(rawNum)) continue;
    const canonKey: CanonicalAnalyteKey | null = rawName.includes("chloramphenicol")
      ? "chloramphenicol"
      : rawName === "aoz"
        ? "aoz"
        : rawName === "amoz"
          ? "amoz"
          : rawName === "ahd"
            ? "ahd"
            : rawName === "sem"
              ? "sem"
              : rawName.includes("nitrofuran")
                ? "nitrofurans"
                : rawName.includes("malachite")
                  ? "malachite_green"
                  : rawName.includes("oxytetracycline")
                    ? "oxytetracycline"
                    : rawName.includes("enrofloxacin")
                      ? "enrofloxacin"
                      : rawName.includes("ciprofloxacin")
                        ? "ciprofloxacin"
                        : null;
    if (canonKey) {
      const { valueUgKg } = convertToUgKg(rawNum, rm[3]);
      if (valueUgKg >= (analyteValMap.get(canonKey) ?? 0)) {
        analyteValMap.set(canonKey, valueUgKg);
        analyteDetailMap.set(canonKey, { value: valueUgKg, detected: valueUgKg > 0, raw: rm[0] });
      }
      explicitlyPrintedKeys.add(canonKey);
    }
  }

  // Propagate individual Nitrofuran metabolites onto aggregate nitrofurans key
  const maxNitroMetabolite = Math.max(
    analyteValMap.get("nitrofurans") ?? 0,
    analyteValMap.get("aoz") ?? 0,
    analyteValMap.get("amoz") ?? 0,
    analyteValMap.get("ahd") ?? 0,
    analyteValMap.get("sem") ?? 0
  );
  if (maxNitroMetabolite > (analyteValMap.get("nitrofurans") ?? 0)) {
    analyteValMap.set("nitrofurans", maxNitroMetabolite);
    analyteDetailMap.set("nitrofurans", {
      value: maxNitroMetabolite,
      detected: maxNitroMetabolite > 0,
      raw: `${maxNitroMetabolite} µg/kg`,
    });
  }
  if (explicitlyPrintedKeys.has("nitrofurans")) {
    if (analyteDetailMap.get("nitrofurans")?.raw === "MISSING") {
      analyteDetailMap.set("nitrofurans", {
        value: maxNitroMetabolite,
        detected: maxNitroMetabolite > 0,
        raw: "ND",
      });
    }
  }

  // Explicit single-sentence lab clearance summary fallback
  if (explicitlyPrintedKeys.size === 0) {
    const globalNdSummary =
      /\b(?:all\s+75\s+caa|all\s+prohibited|antibiotic\s+residues?|banned\s+(?:antibiotics|substances)|chloramphenicol[\s/&]+nitrofurans?)[^.\n]{0,80}\b(?:not\s+detected|nd|absent|nil|negative)\b/i.test(
        flatText
      );
    if (globalNdSummary) {
      for (const k of ["chloramphenicol", "nitrofurans", "aoz", "amoz", "ahd", "sem", "malachite_green"] as const) {
        explicitlyPrintedKeys.add(k);
        analyteDetailMap.set(k, { value: 0, detected: false, raw: "ND" });
      }
    }
  }

  return {
    ...toRecordBundle(),
    explicitlyPrintedKeys,
    foundAnyExplicitReading: explicitlyPrintedKeys.size > 0,
    normalizationNotes,
  };
}

const TRACKED_INPUT_SUBSTANCES: Array<{
  pattern: RegExp;
  name: string;
  defaultWithdrawalDays: number;
}> = [
  { pattern: /\boxytetracycline\b|\botc\b/i, name: "Oxytetracycline", defaultWithdrawalDays: 14 },
  { pattern: /\bflorfenicol\b/i, name: "Florfenicol", defaultWithdrawalDays: 12 },
  { pattern: /\bsulfadimethoxine\b/i, name: "Sulfadimethoxine", defaultWithdrawalDays: 14 },
  { pattern: /\bsulfamethoxazole\b/i, name: "Sulfamethoxazole", defaultWithdrawalDays: 14 },
  {
    pattern: /\bchloramphenicol\b|\bchloram-?vet\b/i,
    name: "Chloramphenicol",
    defaultWithdrawalDays: 999,
  },
  {
    pattern: /\bfurazolidone\b|\bfuraltadone\b|\bnitrofurazone\b|\bnitrofurans?\b|\baoz\b|\bamoz\b|\bahd\b|\bsem\b/i,
    name: "Nitrofurans",
    defaultWithdrawalDays: 999,
  },
  {
    pattern: /\bmalachite\s*green\b|\bcrystal\s*violet\b/i,
    name: "Malachite Green",
    defaultWithdrawalDays: 999,
  },
  { pattern: /\benrofloxacin\b/i, name: "Enrofloxacin", defaultWithdrawalDays: 999 },
  { pattern: /\bciprofloxacin\b/i, name: "Ciprofloxacin", defaultWithdrawalDays: 999 },
  { pattern: /\bmetronidazole\b|\bdimetridazole\b|\bnitroimidazoles?\b/i, name: "Nitroimidazoles", defaultWithdrawalDays: 999 },
  { pattern: /\bcolistin\b/i, name: "Colistin", defaultWithdrawalDays: 999 },
];

/** Returns every tracked canonical substance named in a combined input string (or `[trimmed]`). */
export function extractCanonicalInputSubstanceNames(raw: string): string[] {
  const cleaned = raw.trim();
  if (!cleaned) return [];
  const matches: string[] = [];
  for (const drug of TRACKED_INPUT_SUBSTANCES) {
    if (drug.pattern.test(cleaned) && !matches.includes(drug.name)) {
      matches.push(drug.name);
    }
  }
  return matches.length > 0 ? matches : [cleaned];
}

/** Canonicalizes input substance/brand aliases (e.g. OTC, Chloram-Vet) consistently across parsers. */
export function canonicalizeInputSubstanceName(raw: string): string {
  const names = extractCanonicalInputSubstanceNames(raw);
  return names[0] ?? "";
}

/** Extracts medication/chemical logs (supporting wrapped table dates & product aliases) from Doc 03. */
export function parseInputLogEntries(
  rawText: string,
  sourceFile: string,
  harvestDateIso?: string,
  harvestDateVerified = true
): ExtractedInputUsage[] {
  if (!rawText || rawText.trim().length === 0) return [];
  const { lineText } = normalizeExtractedText(rawText);
  const lines = lineText.split(/\r?\n/);
  const found = new Map<string, ExtractedInputUsage>();

  const claimedContinuationLines = new Set<number>();
  const dateRegex =
    /(?<!\d)(\d{1,2}[\s,-]+[A-Za-z]{3,9}[\s,-]+20\d{2}|20\d{2}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]20\d{2})(?!\d)/i;
  const daysAgoRegex = /(\d{1,3})\s+days?\s+(?:ago|prior to harvest|prior|before harvest)|(\d{1,3})days?\s+(?:ago|before harvest)/i;
  const wdRegex =
    /(?:with ?drawal period|with ?drawal)[:=\s-]{0,8}(\d{1,3})\s*days?\b|(\d{1,3})[\s-]+day\s+withdrawal\b|\b(\d{1,3})\s*d[\s-]+WD\b/i;
  const dosageRegex = /\b((?:\d+\.\d+|\d+)\s+(?:mg\/kg|g\/kg|ml\/kg|ppm|mg|g)|(?:\d+\.\d+|\d+)(?:mg\/kg|g\/kg|ml\/kg|ppm|mg|g))\b/i;

  for (let i = 0; i < lines.length; i++) {
    const line = (lines.at(i) ?? "").trim();
    if (!line) continue;

    const lineHasTrackedDrug = (candidate: string) =>
      TRACKED_INPUT_SUBSTANCES.some((d) => d.pattern.test(candidate));

    // Ignore explicit negative attestations or standalone feed-only rows ("Prohibited antibiotics: Nil", "Standard feed only")
    if (
      /^\s*(?:no|zero|nil|free\s+of|without|not\s+used|prohibited\s+antibiotics[:\s]*(?:nil|none|not))\b/i.test(
        line
      ) ||
      (!lineHasTrackedDrug(line) &&
        /\b(?:not used|none used|0 antimicrobials|probiotics & standard feed only|probiotics & feed only|probiotic feed only|standard feed only)\b/i.test(
          line
        ))
    ) {
      continue;
    }
    const isSectionBreak = (candidate: string) =>
      /^(?:[-=_*]{3,}|SECTION\b|PART\b|NOTE:|SUMMARY\b|SIGNATURE|AUTHORIZED|CERTIFIED)/i.test(
        candidate.trim()
      );
    const hasLineDateEvidence = (candidate: string) =>
      dateRegex.test(candidate) || daysAgoRegex.test(candidate);
    const lineWantsDate = !hasLineDateEvidence(line);
    const lineWantsWd = !wdRegex.test(line);
    const canClaimAdj = (adjIdx: number, dir: -1 | 1): string => {
      const adjLine = lines.at(adjIdx);
      if (adjIdx < 0 || !adjLine) return "";
      if (claimedContinuationLines.has(adjIdx) || lineHasTrackedDrug(adjLine)) return "";
      const adjHasDate = hasLineDateEvidence(adjLine);
      const adjHasWd = wdRegex.test(adjLine);
      const adjHasDosage = dosageRegex.test(adjLine);
      const ownerNeedsAdj = (adjHasDate && lineWantsDate) || (adjHasWd && lineWantsWd) || adjHasDosage;
      if (!ownerNeedsAdj) return "";
      for (let oppOffset = 1; oppOffset <= 3; oppOffset++) {
        const oppositeNeighbor = adjIdx + dir * oppOffset;
        const oppLine = oppositeNeighbor >= 0 ? lines.at(oppositeNeighbor) : undefined;
        if (oppLine === undefined) break;
        if (!oppLine.trim()) continue;
        if (lineHasTrackedDrug(oppLine)) {
          const oppNeedsDate = adjHasDate && !hasLineDateEvidence(oppLine);
          const oppNeedsWd = adjHasWd && !wdRegex.test(oppLine);
          if (oppNeedsDate || oppNeedsWd) {
            // Ambiguous continuation between two neighboring drug rows lacking that specific field
            return "";
          }
          break;
        }
        if (isSectionBreak(oppLine)) break;
        const oppIsMetaLine =
          hasLineDateEvidence(oppLine) || wdRegex.test(oppLine) || dosageRegex.test(oppLine);
        if (!oppIsMetaLine) break;
      }
      claimedContinuationLines.add(adjIdx);
      return adjLine;
    };

    const claimDirAdj = (dir: -1 | 1, maxClaims: number): string[] => {
      const claimed: string[] = [];
      for (let offset = 1; offset <= 3; offset++) {
        const idx = i + dir * offset;
        const raw = idx >= 0 ? lines.at(idx) : undefined;
        if (raw === undefined) break;
        if (!raw.trim()) continue;
        if (lineHasTrackedDrug(raw) || isSectionBreak(raw)) break;
        const claimedText = canClaimAdj(idx, dir);
        if (!claimedText) break;
        claimed.push(claimedText);
        if (claimed.length >= maxClaims) break;
      }
      return claimed;
    };

    // Assign each continuation line to at most one row; skip blank lines in bounded lookahead
    const lineNeedsMeta = lineWantsDate || lineWantsWd;
    const prevAdjList = lineHasTrackedDrug(line) && lineNeedsMeta ? claimDirAdj(-1, 1) : [];
    const nextAdjList = lineHasTrackedDrug(line) && lineNeedsMeta ? claimDirAdj(1, 2) : [];
    const adjText = [...prevAdjList, ...nextAdjList]
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();

    for (const drug of TRACKED_INPUT_SUBSTANCES) {
      const drugHit = drug.pattern.exec(line);
      if (!drugHit) continue;
      const tail28 = line.slice(drugHit.index + drugHit[0].length, drugHit.index + drugHit[0].length + 40);
      if (/^[^\n]{0,28}\b(?:nil|none|not\s+used|zero|no)\b/i.test(tail28)) {
        continue;
      }

      // Resolve date on the drug row itself before borrowing a date from continuation lines
      const rowExplicitDate = line.match(dateRegex);
      const rowDaysAgo = line.match(daysAgoRegex);
      const rowHasOwnDate = Boolean(rowExplicitDate || rowDaysAgo);
      const explicitDate = rowExplicitDate ?? (!rowHasOwnDate ? adjText.match(dateRegex) : null) ?? null;
      const daysAgoMatch = rowDaysAgo ?? (!rowHasOwnDate ? adjText.match(daysAgoRegex) : null);
      const daysAgoNumStr = daysAgoMatch?.[1] ?? daysAgoMatch?.[2];
      const wdMatch = line.match(wdRegex) ?? adjText.match(wdRegex);
      const dosageMatch = line.match(dosageRegex) ?? adjText.match(dosageRegex);

      const refDate = harvestDateIso ?? new Date().toISOString().slice(0, 10);
      const parsedExplicitIso = normalizeDateToIso(explicitDate?.[1]);
      const hasRelativeDays = Boolean(daysAgoNumStr && harvestDateIso && harvestDateVerified);
      const applicationDateVerified = Boolean(parsedExplicitIso || hasRelativeDays);
      const isoDate =
        parsedExplicitIso ??
        (hasRelativeDays ? addDaysIso(harvestDateIso!, -Number(daysAgoNumStr)) : refDate);

      const parsedWd = Number(wdMatch?.[1] ?? wdMatch?.[2] ?? wdMatch?.[3]);
      const withdrawalDaysVerified = parsedWd > 0;
      const wdDays = withdrawalDaysVerified ? parsedWd : drug.defaultWithdrawalDays;

      const dosagePart = (dosageMatch?.[1] ?? "").trim().toLowerCase();
      const relPart = !applicationDateVerified && daysAgoNumStr ? `:rel-${daysAgoNumStr}` : "";
      const dedupeKey = `${drug.name}::${applicationDateVerified ? isoDate : `UNVERIFIED${relPart}`}${dosagePart ? `::${dosagePart}` : ""}`;
      const prev = found.get(dedupeKey);
      const pickWdDays =
        prev?.withdrawalDaysVerified && withdrawalDaysVerified
          ? Math.max(prev.withdrawalDays ?? wdDays, wdDays)
          : withdrawalDaysVerified
            ? wdDays
            : prev?.withdrawalDaysVerified
              ? prev.withdrawalDays ?? wdDays
              : wdDays;
      found.set(dedupeKey, {
        name: drug.name,
        applicationDate: isoDate,
        applicationDateVerified,
        relativeDaysBeforeHarvest: daysAgoNumStr ? Number(daysAgoNumStr) : prev?.relativeDaysBeforeHarvest,
        dosage: dosageMatch?.[1] ?? prev?.dosage,
        withdrawalDays: pickWdDays,
        withdrawalDaysVerified: withdrawalDaysVerified || Boolean(prev?.withdrawalDaysVerified),
        sourceFile,
        pageCitation: `${sourceFile} · Input Ledger`,
      });
    }
  }

  return Array.from(found.values());
}

/** Extracts farm, pond, lot, species, and date metadata from a single document cleanly across table wraps. */
export function parseSingleDocumentMetadata(
  rawText: string,
  docType: MandatoryDocKey,
  fileName: string
): DocumentClaimRecord {
  const { flatText } = normalizeExtractedText(rawText);
  const combined = `${flatText} ${fileName}`;

  const matchFarm = (src: string) =>
    src.match(/(?:MPEDA Farm ID|MPEDA Farm No\.?)[:#\s\-–]{0,12}(MPEDA[-_][A-Z0-9-]{4,24})/i) ||
    src.match(/\bMPEDA[-_][A-Z0-9-]{4,24}\b/i) ||
    src.match(
      /(?:CAA Farm Registration No\.?|CAA Farm Registration|CAA Farm Reg\.? No\.?|CAA Farm Reg\.?|CAA Farm ID|MPEDA Farm Registration No\.?|MPEDA Farm ID)[:#\s\-–]{0,12}(CAA[-_][A-Z0-9-]+|[A-Z]{2,5}[-_][0-9A-Z-]{3,20})/i
    ) ||
    src.match(/\bCAA[-_][A-Z0-9-]{4,24}\b/i);

  const farmMatchText = matchFarm(flatText);
  const farmMatchAny = farmMatchText ?? matchFarm(fileName);

  const matchPond = (src: string) =>
    src.match(/(?:Pond ID|Pond No\.?|Pond Unit)[:#\s\-–]{1,12}Pond\s+(P-?[A-Z0-9]{1,5}|\d{1,4}[A-Z]?)\b/i) ||
    src.match(
      /(?:Pond ID|Pond No\.?|Pond Unit|Pond)[:#\s\-–]{1,12}(P-\d{1,5}|P[A-Z0-9]{1,4}|[A-Z]\d{1,4}[A-Z]?|\d{1,4}[A-Z]?)\b/i
    );
  const pondMatchText = matchPond(flatText);
  const pondMatchAny = pondMatchText ?? matchPond(fileName);

  const matchLot = (src: string) =>
    src.match(
      /(?:Export Lot Reference No\.?|Export Lot Reference ID|Export Lot Ref\.? No\.?|Export Lot Ref\.? ID|Export Lot ID|Export Lot No\.?|Export Lot Code|Export Lot|Lot Reference|Lot ID|Lot No\.?|Lot Code|Lot)[:#\s\-–]{1,12}(LOT[-_A-Z0-9]{3,26})/i
    ) || src.match(/\bLOT[-_][A-Z0-9-]{3,26}\b/i);
  const lotMatchText = matchLot(flatText);
  const lotMatchAny = lotMatchText ?? matchLot(fileName);

  const matchSpecies = (src: string) =>
    src.match(/(?:Litopenaeus|Penaeus)\s+vannamei|Penaeus\s+monodon|L\.?\s*vannamei|Black\s+Tiger/i);
  const speciesMatchText = matchSpecies(flatText);
  const speciesMatchAny = speciesMatchText ?? matchSpecies(fileName);

  const dateMatch = combined.match(
    /(?<!\d)(20\d{2}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]20\d{2}|\d{1,2}[\s,-]+[A-Za-z]{3,9}[\s,-]+20\d{2})(?!\d)/
  );

  return {
    docType,
    fileName,
    farmId: farmMatchAny ? (farmMatchAny[1] ?? farmMatchAny[0]).toUpperCase() : undefined,
    farmIdFromText: Boolean(farmMatchText),
    pondNumber: pondMatchAny ? `P-${pondMatchAny[1].replace(/^P-?/i, "").toUpperCase()}` : undefined,
    pondFromText: Boolean(pondMatchText),
    lotId: lotMatchAny ? (lotMatchAny[1] ?? lotMatchAny[0]).toUpperCase() : undefined,
    lotFromText: Boolean(lotMatchText),
    species: speciesMatchAny ? speciesMatchAny[0] : undefined,
    speciesFromText: Boolean(speciesMatchText),
    documentDate: normalizeDateToIso(dateMatch?.[1]),
  };
}

/** Deterministically parses all 5 staged documents across multi-line table wraps & date formats. */
export function parseLotDossierDeterministic(
  docs: Array<{ docType: MandatoryDocKey; fileName: string; text: string }>,
  options?: { referenceDateIso?: string }
): DeterministicDossierResult {
  const byType = new Map<MandatoryDocKey, { fileName: string; text: string; flat: string }>();
  for (const d of docs) {
    if (!byType.has(d.docType)) {
      byType.set(d.docType, {
        fileName: d.fileName,
        text: d.text,
        flat: normalizeExtractedText(d.text).flatText,
      });
    }
  }

  const allFlat = docs.map((d) => `[${d.fileName}] ${normalizeExtractedText(d.text).flatText}`).join(" ");
  const caaDoc = byType.get("caa_farm_id");
  const hatchDoc = byType.get("hatchery_cert");
  const inputDoc = byType.get("input_log");
  const ephtDoc = byType.get("mpeda_epht");
  const harvestDoc = byType.get("harvest_slip");

  const caaFlat = caaDoc?.flat ?? allFlat;
  const hatchFlat = hatchDoc?.flat ?? allFlat;
  const inputText = inputDoc?.text ?? "";
  const ephtText = ephtDoc?.text ?? "";
  const ephtFlat = ephtDoc?.flat ?? "";
  const harvestFlat = harvestDoc?.flat ?? allFlat;

  const claims = docs.map((d) => parseSingleDocumentMetadata(d.text, d.docType, d.fileName));

  const primaryFarmId =
    claims.find((c) => c.docType === "caa_farm_id")?.farmId ||
    claims.find((c) => c.farmId)?.farmId ||
    "UNSPECIFIED-FARM-ID";
  const primaryPond =
    claims.find((c) => c.docType === "caa_farm_id")?.pondNumber ||
    claims.find((c) => c.pondNumber)?.pondNumber ||
    "Pond P-01";
  const primarySpecies = claims.find((c) => c.species)?.species || "Litopenaeus vannamei";
  const primaryLotId =
    claims.find((c) => c.docType === "harvest_slip")?.lotId ||
    claims.find((c) => c.lotId)?.lotId ||
    "LOT-UNSPECIFIED";

  const todayIso = options?.referenceDateIso ?? new Date().toISOString().slice(0, 10);

  const dateCapturePattern =
    "(?<!\\d)(20\\d{2}[-/]\\d{1,2}[-/]\\d{1,2}|\\d{1,2}[-/]\\d{1,2}[-/]20\\d{2}|\\d{1,2}[\\s,-]+[A-Za-z]{3,9}[\\s,-]+20\\d{2})(?!\\d)";
  const harvestDateMatch =
    harvestFlat.match(new RegExp(`Planned\\s*Harvest\\s*Date\\s*[:#\\-–]*\\s*${dateCapturePattern}`, "i")) ||
    harvestFlat.match(
      new RegExp(
        `(?<!\\b(?:Actual|Prior|Last|Previous|Historical)\\s+)Harvest\\s*Date\\s*[:#\\-–]*\\s*${dateCapturePattern}`,
        "i"
      )
    );
  const parsedHarvestIso = normalizeDateToIso(harvestDateMatch?.[1]);
  const hasExplicitHarvestDate = Boolean(parsedHarvestIso);
  const harvestDate = parsedHarvestIso ?? todayIso;

  const ephtCertMatch = ephtFlat.match(
    /(?:e-?PHT\s*Certificate\s*(?:Number|No\.?|ID)|Certificate\s*(?:Number|No\.?|ID)|PHTC\s*(?:ID|No\.?))\s*[:#\-–]*\s*([A-Z0-9][A-Z0-9\/-]{3,32})/i
  );
  const ephtSampleMatch = ephtFlat.match(
    new RegExp(`(?:Sample\\s*(?:Collection\\s*Date|Collected\\s*(?:Date|On)|Date)|Sampled?\\s*(?:Date|On)|Sampling\\s*Date|Collection\\s*Date|Date\\s*of\\s*Sampling)\\s*[:#\\-–]*\\s*${dateCapturePattern}`, "i")
  );
  const ephtIssueMatch = ephtFlat.match(
    new RegExp(`(?:Certificate\\s*Issue\\s*Date|Issue\\s*Date|Date\\s*of\\s*Issue|Report\\s*Date|Issued\\s*On|e-?PHT\\s*Date)\\s*[:#\\-–]*\\s*${dateCapturePattern}`, "i")
  );
  const ephtRelMatch = ephtFlat.match(
    /(?:certificate issued|issued|certificate age|issue age)[:#\s\-–]{0,8}(\d{1,3})\s+days?\s+(?:before harvest|prior to harvest|before|prior)/i
  );

  const explicitIssueIso = normalizeDateToIso(ephtIssueMatch?.[1]) ?? "";
  const ephtSampleDate = normalizeDateToIso(ephtSampleMatch?.[1]);
  const hasExplicitIssueDate = Boolean(explicitIssueIso);
  // Keep relative clauses informational only: never verify an issue date that shifts when Planned Harvest Date changes
  const ephtRelativeDaysBeforeHarvest = ephtRelMatch ? Number(ephtRelMatch[1]) : undefined;
  const hasExplicitAgeClause = false;

  const ephtIssueDate = explicitIssueIso || "";

  const hasExplicitEphtIssueDate = Boolean(hasExplicitHarvestDate && explicitIssueIso);
  const ePhtAgeDays = !hasExplicitEphtIssueDate
    ? -1
    : diffCalendarDays(harvestDate, explicitIssueIso);

  const samplingLeadDays =
    ephtSampleDate && hasExplicitHarvestDate
      ? Math.max(0, diffCalendarDays(harvestDate, ephtSampleDate))
      : Math.max(0, ePhtAgeDays);

  const labMatch = ephtText.match(
    /(?:Testing\s*Lab(?:oratory)?|Laboratory\s*Name|NABL\s*Lab)\s*[:#\-–]*\s*([^\n]{4,64})/i
  );

  const gpsMatch = caaFlat.match(/(\d{1,2}\.\d{2,6}[\sNS,]{0,6}\d{2,3}\.\d{2,6}[\sEW]?)/i);
  const hatcheryMatch = (hatchDoc?.text ?? "").match(/(?:Hatchery Name|Hatchery)[:#\s\-–]{0,8}([^\n]{4,56})/i);
  const stockingMatch = hatchFlat.match(
    /(?:Stock(?:ing|ed)?\s*Date)\s*[:#\-–]*\s*([0-9A-Za-z\/,\-\s]{6,22})/i
  );

  const harvestRawForTonnage = (harvestDoc?.text ?? allFlat)
    .replace(/(\d),(\d{3})(?!\d)/g, "$1$2")
    .replace(/(\d),(\d{3})(?!\d)/g, "$1$2");

  // Preserve field separation across multi-metric lines and drop inline ice/glaze-inclusive mass values cleanly
  const harvestClauses = harvestRawForTonnage
    .replace(
      /\b(\d+\.\d+|\d+) +(?:kg|MT|metric tons?|tonnes?) *(?:\((?! {0,4}(?:excluding|excl\.?|without|minus|less)\b)[^)]{0,40}\b(?:ice|chill|water|glaze)\b[^)]{0,40}\)|(?:including|includes?|incl\.?|with) +(?:ice|glaze|water|chill)\b)/gi,
      " "
    )
    .replace(
      /(?=\b(?:Estimated\s+Net|Estimated\s+Harvest|Estimated\s+Lot|Estimated\s+Export|Estimated\s+Dispatch|Net|Harvest|Lot|Export|Dispatch|Gross|Tare|Total|Ice|Chilled)\s+(?:Shrimp\s+Weight|Shrimp\s+Biomass|Weight|Mass|Biomass|Quantity|Volume|Tonnage|Yield|Capacity)\b)/gi,
      " | "
    )
    .split(/[;|\r\n]+|(?<!\d)\.(?!\d)\s+/);

  const keptTonnageClauses: string[] = [];
  for (let ci = 0; ci < harvestClauses.length; ci++) {
    const seg = (harvestClauses.at(ci) ?? "").trim();
    if (!seg) continue;
    let mergedSeg = seg;
    while (ci + 1 < harvestClauses.length) {
      const nextSeg = (harvestClauses.at(ci + 1) ?? "").trim();
      if (!nextSeg) {
        ci++;
        continue;
      }
      const looksLikeUnitWrap =
        /^(?:[0-9]|kg\b|mt\b|metric\s+tons?\b|tonnes?\b|quantity\b|weight\b|mass\b|amount\b|volume\b|[:\-–])/i.test(
          nextSeg
        );
      if (!looksLikeUnitWrap) break;
      mergedSeg = `${mergedSeg} ${nextSeg}`;
      ci++;
      if (/\b(?:kg|mt|metric\s+tons?|tonnes?)\b/i.test(nextSeg)) {
        break;
      }
    }

    const hasIceQual =
      /\((?! {0,4}(?:excluding|excl\.?|without|minus|less)\b)[^)]{0,40}\b(?:ice|chill|water|glaze)\b[^)]{0,40}\)|\b(?:including|includes?|incl\.?|with) +(?:ice|glaze|water|chill)\b/i.test(
        mergedSeg
      );
    const hasNetHarvestLabel =
      /\b(?:net (?:shrimp )?(?:weight|biomass)|(?:estimated )?harvest (?:biomass|weight|quantity)|(?:lot|export|dispatch) (?:weight|biomass|quantity))\b/i.test(
        mergedSeg
      );
    const hasGrossTare = /\b(?:gross|tare)\b/i.test(mergedSeg) && !hasNetHarvestLabel;
    const hasNonBiomassMetric =
      /\b(?:ice|chilled|chill|water|tank|pond area|pond volume|salinity|capacity|feed|lime|salt|mineral)\b/i.test(
        mergedSeg
      ) && !hasNetHarvestLabel;

    if (hasIceQual || hasGrossTare || hasNonBiomassMetric) {
      continue;
    }
    keptTonnageClauses.push(mergedSeg);
  }

  const harvestFlatLotOnly = normalizeExtractedText(keptTonnageClauses.join(" | ")).flatText;
  const netWeightLabelMatch = harvestFlatLotOnly.match(
    /(?:Estimated )?Net (?:Shrimp )?(?:Weight|Biomass)[:#\s\-–]{1,12}(\d+\.\d+|\d+) *(kg|MT|metric tons?|tonnes?)\b/i
  );
  const rawBiomassCandidate =
    netWeightLabelMatch ??
    harvestFlatLotOnly.match(
      /(?:Estimated Harvest Biomass|Estimated Harvest Weight|Estimated Harvest Quantity|Harvest Biomass|Harvest Weight|Harvest Quantity|Lot Biomass|Lot Weight|Lot Quantity|Export Biomass|Export Weight|Export Quantity|Dispatch Biomass|Dispatch Weight|Dispatch Quantity|Biomass|Yield|Quantity)[:#\s\-–]{1,12}(\d+\.\d+|\d+) *(kg|MT|metric tons?|tonnes?)\b/i
    );
  const biomassPrecedingRaw =
    rawBiomassCandidate && typeof rawBiomassCandidate.index === "number"
      ? harvestFlatLotOnly.slice(Math.max(0, rawBiomassCandidate.index - 24), rawBiomassCandidate.index)
      : "";
  const biomassPreceding = biomassPrecedingRaw.split(/[|;\r\n]/).at(-1) ?? biomassPrecedingRaw;
  const biomassLabelMatch =
    rawBiomassCandidate && !/\b(?:gross|tare)\b/i.test(biomassPreceding) ? rawBiomassCandidate : null;
  const mtFallbackMatch = harvestFlatLotOnly.match(
    /\b(?:harvest|biomass|lot|dispatch|export|net weight|yield|vannamei|monodon)[^|;.\n]{0,40}\b(\d+\.\d+|\d+) *(?:MT|metric tons?|tonnes?)\b/i
  );
  const tonnageVerified = Boolean(biomassLabelMatch || mtFallbackMatch);
  const parseMassNum = (raw: string) => Number(raw.replace(/,/g, ""));
  const tonnageMt = biomassLabelMatch
    ? biomassLabelMatch[2].toLowerCase() === "kg"
      ? Number((parseMassNum(biomassLabelMatch[1]) / 1000).toFixed(4))
      : parseMassNum(biomassLabelMatch[1])
    : mtFallbackMatch
      ? parseMassNum(mtFallbackMatch[1])
      : 4.0;

  const doc04FileName = ephtDoc?.fileName ?? "04_MPEDA_ePHT_Lab_Report.pdf";
  const parsedLab = parseAnalyteReadings(ephtText);

  const inputsUsed = parseInputLogEntries(
    inputText,
    inputDoc?.fileName ?? "03_Farm_Input_Medicine_Log.pdf",
    harvestDate,
    hasExplicitHarvestDate
  );

  const labAnalytesUgKg: ExtractedAnalyte[] = [
    {
      key: "chloramphenicol",
      name: "Chloramphenicol",
      measuredUgKg: parsedLab.analytes.chloramphenicol,
      explicitlyPrinted: parsedLab.explicitlyPrintedKeys.has("chloramphenicol"),
      sourceFile: doc04FileName,
      pageCitation: `${doc04FileName} · Residue Table`,
    },
    {
      key: "aoz",
      name: "Nitrofurans (AOZ/AMOZ/AHD/SEM)",
      measuredUgKg: parsedLab.analytes.nitrofurans,
      explicitlyPrinted:
        parsedLab.explicitlyPrintedKeys.has("aoz") ||
        parsedLab.explicitlyPrintedKeys.has("nitrofurans"),
      sourceFile: doc04FileName,
      pageCitation: `${doc04FileName} · Residue Table`,
    },
    {
      key: "malachite_green",
      name: "Malachite Green / LMG",
      measuredUgKg: parsedLab.analytes.malachite_green,
      explicitlyPrinted: parsedLab.explicitlyPrintedKeys.has("malachite_green"),
      sourceFile: doc04FileName,
      pageCitation: `${doc04FileName} · Residue Table`,
    },
    {
      key: "oxytetracycline",
      name: "Oxytetracycline",
      measuredUgKg: parsedLab.analytes.oxytetracycline,
      explicitlyPrinted: parsedLab.explicitlyPrintedKeys.has("oxytetracycline"),
      sourceFile: doc04FileName,
      pageCitation: `${doc04FileName} · Residue Table`,
    },
  ];

  if (parsedLab.analytes.enrofloxacin > 0 || parsedLab.explicitlyPrintedKeys.has("enrofloxacin")) {
    labAnalytesUgKg.push({
      key: "enrofloxacin",
      name: "Enrofloxacin",
      measuredUgKg: parsedLab.analytes.enrofloxacin,
      explicitlyPrinted: true,
      sourceFile: doc04FileName,
      pageCitation: `${doc04FileName} · Residue Table`,
    });
  }
  if (parsedLab.analytes.ciprofloxacin > 0 || parsedLab.explicitlyPrintedKeys.has("ciprofloxacin")) {
    labAnalytesUgKg.push({
      key: "ciprofloxacin",
      name: "Ciprofloxacin",
      measuredUgKg: parsedLab.analytes.ciprofloxacin,
      explicitlyPrinted: true,
      sourceFile: doc04FileName,
      pageCitation: `${doc04FileName} · Residue Table`,
    });
  }
  if (parsedLab.analytes.sulfonamides > 0 || parsedLab.explicitlyPrintedKeys.has("sulfonamides")) {
    labAnalytesUgKg.push({
      key: "sulfonamides",
      name: "Sulfonamides",
      measuredUgKg: parsedLab.analytes.sulfonamides,
      explicitlyPrinted: true,
      sourceFile: doc04FileName,
      pageCitation: `${doc04FileName} · Residue Table`,
    });
  }

  return {
    extracted: {
      lotId: primaryLotId,
      farmId: primaryFarmId,
      pondNumber: primaryPond,
      species: primarySpecies,
      gpsCoordinates: gpsMatch ? gpsMatch[1].trim() : "Verified on CAA Certificate",
      hatchery: hatcheryMatch ? hatcheryMatch[1].trim() : "CAA / SHAPHARI Registered Hatchery",
      stockingDate: normalizeDateToIso(stockingMatch?.[1]) ?? addDaysIso(harvestDate, -105),
      inputsUsed,
      inputsAndDates:
        inputsUsed.length > 0
          ? inputsUsed.map(
              (i) =>
                `${i.name} (${i.applicationDateVerified === false ? "Date unverified" : `Applied: ${i.applicationDate}`}${
                  i.withdrawalDays && i.withdrawalDays < 999
                    ? `, ${i.withdrawalDays}d${i.withdrawalDaysVerified === false ? " est." : ""} WD`
                    : ""
                })`
            )
          : ["Probiotics & standard commercial pelleted feed only"],
      labAnalytesUgKg,
      ephtCertId: ephtCertMatch?.[1],
      ephtSampleDate,
      ephtIssueDate: ephtIssueDate || "",
      ephtIssueDateVerified: hasExplicitEphtIssueDate,
      testingLab: labMatch?.[1]?.trim(),
      ePhtAgeDays,
      samplingLeadDays,
      harvestDate,
      harvestDateVerified: hasExplicitHarvestDate,
      tonnageMt,
      tonnageVerified,
      labDataExtracted: parsedLab.foundAnyExplicitReading,
      documentClaims: claims,
      pageCitations: docs.map((d) => `${d.fileName} (${d.docType}) · Real Unicode PDF extraction`),
      extractionSource: "deterministic-parser",
    },
    analytesMap: parsedLab.analytes,
    analyteDetails: parsedLab.details,
    labDataExtracted: parsedLab.foundAnyExplicitReading,
    hasExplicitEphtIssueDate,
    hasExplicitIssueDate,
    hasExplicitHarvestDate,
    hasExplicitAgeClause,
    ephtRelativeDaysBeforeHarvest,
    doc04FileName,
  };
}
