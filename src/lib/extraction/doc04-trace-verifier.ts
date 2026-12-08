import { normalizeDateToIso, type CanonicalAnalyteKey } from "@/lib/extraction/deterministic-parser";

interface DigitalAnalyteSpec {
  key: CanonicalAnalyteKey;
  testRx: RegExp;
  globalRx: RegExp;
  isNitro: boolean;
}

const DIGITAL_DOC04_ANALYTE_SPECS: ReadonlyArray<DigitalAnalyteSpec> = [
  {
    key: "chloramphenicol",
    testRx: /\bchloramphenicol\b|\bcap\b/i,
    globalRx: /\bchloramphenicol\b|\bcap\b/gi,
    isNitro: false,
  },
  {
    key: "nitrofurans",
    testRx: /\bnitrofurans?\b|\bnf[-\s]?metabolites?\b|\bfurazolidone\b|\baoz\b[^.\n]{0,20}\bamoz\b/i,
    globalRx: /\bnitrofurans?\b|\bnf[-\s]?metabolites?\b|\bfurazolidone\b|\baoz\b[^.\n]{0,20}\bamoz\b/gi,
    isNitro: true,
  },
  { key: "aoz", testRx: /\baoz\b/i, globalRx: /\baoz\b/gi, isNitro: true },
  { key: "amoz", testRx: /\bamoz\b/i, globalRx: /\bamoz\b/gi, isNitro: true },
  { key: "ahd", testRx: /\bahd\b/i, globalRx: /\bahd\b/gi, isNitro: true },
  { key: "sem", testRx: /\bsem\b/i, globalRx: /\bsem\b/gi, isNitro: true },
  {
    key: "malachite_green",
    testRx: /malachite\s*green|\blmg\b/i,
    globalRx: /malachite\s*green|\blmg\b/gi,
    isNitro: false,
  },
  {
    key: "oxytetracycline",
    testRx: /\boxytetracycline\b|\botc\b/i,
    globalRx: /\boxytetracycline\b|\botc\b/gi,
    isNitro: false,
  },
  { key: "enrofloxacin", testRx: /\benrofloxacin\b/i, globalRx: /\benrofloxacin\b/gi, isNitro: false },
  { key: "ciprofloxacin", testRx: /\bciprofloxacin\b/i, globalRx: /\bciprofloxacin\b/gi, isNitro: false },
  {
    key: "sulfonamides",
    testRx: /\bsulfonamides?\b|\bsulfa/i,
    globalRx: /\bsulfonamides?\b|\bsulfa/gi,
    isNitro: false,
  },
];

/** Pattern matching MPEDA e-PHT certificate issue date labels across Tier-1/OCR text. */
export const ISSUE_DATE_LABEL_RX =
  /\b(?:certificate\s+issue\s+date|issue\s+date|date\s+of\s+issue|issued\s+on|issued\s+date|issued|report\s+date|e-?pht\s+date|certified\s+on|certified\s+date)\b/gi;
/** Pattern matching pond sample collection date labels in Doc 04 lab reports. */
export const SAMPLE_DATE_LABEL_RX =
  /\b(?:sample\s+collection\s+date|sample\s+collected\s+date|sample\s+collected\s+on|sample\s+date|sampled\s+date|sampled\s+on|sampling\s+date|collection\s+date|date\s+of\s+sampling)\b/gi;
/** Pattern matching planned pond harvest date labels in Doc 05 batch slips. */
export const PLANNED_HARVEST_DATE_LABEL_RX =
  /\b(?:planned|scheduled|target|expected)\s*(?:harvest|pond\s*harvest)\s*date\b|(?<!\b(?:actual|prior|last|previous|historical)\s+)harvest\s*date\b/gi;

function readAnalyteRecord(map: Record<CanonicalAnalyteKey, number>, key: CanonicalAnalyteKey): number {
  for (const [k, v] of Object.entries(map)) {
    if (k === key) return v;
  }
  return 0;
}

/** Merges an analyte measurement into `map` by preserving the maximum numeric value per key. */
export function updateMaxAnalyteRecord(
  map: Record<CanonicalAnalyteKey, number>,
  key: CanonicalAnalyteKey,
  val: number
): void {
  const updated = new Map<string, number>(Object.entries(map));
  updated.set(key, Math.max(updated.get(key) ?? 0, val));
  Object.assign(map, Object.fromEntries(updated));
}

/** Normalizes a Gemini JSON analyte key alias to a canonical AquaGate `CanonicalAnalyteKey`. */
export function normalizeGeminiKey(rawKey: string): CanonicalAnalyteKey | null {
  const k = rawKey.toLowerCase().trim();
  if (k.includes("chloramphenicol") || k === "cap") return "chloramphenicol";
  if (k === "aoz") return "aoz";
  if (k === "amoz") return "amoz";
  if (k === "ahd") return "ahd";
  if (k === "sem") return "sem";
  if (k.includes("nitrofuran") || k.includes("furazolidone")) return "nitrofurans";
  if (k.includes("malachite")) return "malachite_green";
  if (k.includes("oxytetracycline") || k === "otc") return "oxytetracycline";
  if (k.includes("enrofloxacin")) return "enrofloxacin";
  if (k.includes("ciprofloxacin")) return "ciprofloxacin";
  if (k.includes("sulfa")) return "sulfonamides";
  return null;
}

function isNitroKey(key: string): boolean {
  return key === "nitrofurans" || key === "aoz" || key === "amoz" || key === "ahd" || key === "sem";
}

function isLimitOrNdMatch(rowText: string, idx: number, matchLen: number): boolean {
  const leftCtx = rowText.slice(Math.max(0, idx - 32), idx);
  const rightCtx = rowText.slice(idx + matchLen, Math.min(rowText.length, idx + matchLen + 28));
  if (/[<≤]\s*$/i.test(leftCtx)) return true;
  if (
    /\b(?:mrl|rpa|limit|limits|lod|loq|dl|ql|threshold|max(?:imum)?|standard|norm|safe\s*limit|tolerance|criteria|cut-?off)\b/i.test(
      leftCtx
    )
  ) {
    return true;
  }
  if (/\bn\. ?d\.(?!\w)|\b(?:not\s+detected|nd|absent|nil|negative)\b/i.test(leftCtx)) {
    return true;
  }
  if (/^\s*(?:\([^)]*(?:rpa|mrl|limit|lod|loq|max)[^)]*\)|\/\s*(?:nd|not\s*detected))/i.test(rightCtx)) {
    return true;
  }
  return false;
}

const ND_TOKEN_RX =
  /\bn\. ?d\.(?!\w)|\b(?:not\s+detected|below\s+loq|nd|absent|nil|negative|bql|blq)\b|<\s*(?:\d+\.\d+|\d+)|(?<![.\d])(?:0\.0+|0)\s*(?:µg|ug|mg|ppb|ppm)?\s*\/\s*kg\b/i;
const MEASURED_CONC_RX =
  /(?<![<=\d.])(?:[1-9]\d*\.\d+|[1-9]\d*|0\.[1-9]\d*)\s*(?:µg|ug|mg|ppb|ppm)\s*\/\s*kg\b/gi;
const MEASURED_UNIT_RX =
  /(?<![<≤.\d])(\d+\.\d+|\d+)\s*(?:(µg|ug|mcg)\s*\/\s*kg\b|(ppb)\b|(mg)\s*\/\s*kg\b|(ppm)\b)/gi;
const ROW_BOUNDARY_RX = /(?:[;|)\r\n]|\b(?:non-compliant|compliant|pass|fail)\b)/gi;
const ND_BEFORE_RX = /\bn\. ?d\.(?!\w)|\b(?:not\s+detected|nd|absent|nil|negative)\b/i;

function findNextOtherIndex(slice: string, otherAnalyteSpecs: DigitalAnalyteSpec[]): number {
  let earliest = -1;
  for (const other of otherAnalyteSpecs) {
    const hit = other.testRx.exec(slice);
    if (hit && hit.index > 3 && (earliest < 0 || hit.index < earliest)) {
      earliest = hit.index;
    }
  }
  return earliest;
}

function hasNdFollowingMatch(after: string): boolean {
  const ndAfter = after.match(ND_TOKEN_RX);
  if (!ndAfter || typeof ndAfter.index !== "number") return false;
  const beforeNd = after.slice(0, ndAfter.index);
  const hasPriorConc = Array.from(beforeNd.matchAll(MEASURED_CONC_RX)).some((cm) => {
    const cIdx = cm.index ?? 0;
    const lead = beforeNd.slice(Math.max(0, cIdx - 18), cIdx);
    return !/\b(?:mrl|rpa|limit|max|std|standard|threshold|lod|loq)\s*[:(]?\s*$/i.test(lead);
  });
  return !hasPriorConc && !/\/\s*$/i.test(beforeNd.trimEnd());
}

function hasNdPrecedingMatch(doc04Flat: string, matchStart: number, canon: CanonicalAnalyteKey): boolean {
  const beforeRaw = doc04Flat.slice(Math.max(0, matchStart - 36), matchStart);
  const boundMatches = Array.from(
    beforeRaw.matchAll(
      /(?:[;|)]|\b(?:non-compliant|compliant|pass|fail)\b|(?:µg|ug|mg|ppb|ppm)\s*\/\s*kg\b)/gi
    )
  );
  const lastBound = boundMatches.at(-1);
  const sameRowBefore =
    lastBound && typeof lastBound.index === "number"
      ? beforeRaw.slice(lastBound.index + lastBound[0].length)
      : beforeRaw;
  const ndBeforeToken = sameRowBefore.match(ND_BEFORE_RX);
  if (!ndBeforeToken || typeof ndBeforeToken.index !== "number") return false;

  const prefixBeforeNd = sameRowBefore.slice(0, ndBeforeToken.index);
  const betweenNdAndAnalyte = sameRowBefore.slice(ndBeforeToken.index + ndBeforeToken[0].length);
  const strippedNitro = isNitroKey(canon)
    ? betweenNdAndAnalyte.replace(/\b(?:nitrofurans?|aoz|amoz|ahd|sem)\b/gi, "")
    : betweenNdAndAnalyte;
  return (
    /^[:\s(\/,&-]*$/.test(strippedNitro) &&
    !DIGITAL_DOC04_ANALYTE_SPECS.some((s) => s.testRx.test(prefixBeforeNd))
  );
}

function hasNdEvidenceNearMatch(params: {
  doc04Flat: string;
  match: RegExpMatchArray;
  canon: CanonicalAnalyteKey;
  otherAnalyteSpecs: DigitalAnalyteSpec[];
}): boolean {
  const { doc04Flat, match, canon, otherAnalyteSpecs } = params;
  const start = match.index ?? 0;
  let after = doc04Flat.slice(start + match[0].length, start + match[0].length + 75);
  const nextOtherIdx = findNextOtherIndex(after, otherAnalyteSpecs);
  if (nextOtherIdx > 3) after = after.slice(0, nextOtherIdx);
  return hasNdFollowingMatch(after) || hasNdPrecedingMatch(doc04Flat, start, canon);
}

function hitBelongsToPrecedingAnalyte(
  doc04Flat: string,
  absHitStart: number,
  otherAnalyteSpecs: DigitalAnalyteSpec[]
): boolean {
  const precedeCtx = doc04Flat.slice(Math.max(0, absHitStart - 60), absHitStart);
  const lastBound = Array.from(precedeCtx.matchAll(ROW_BOUNDARY_RX)).at(-1);
  const afterBound =
    lastBound && typeof lastBound.index === "number"
      ? precedeCtx.slice(lastBound.index + lastBound[0].length)
      : precedeCtx;
  return otherAnalyteSpecs.some((s) => s.testRx.test(afterBound));
}

function hasNumericEvidenceNearMatch(params: {
  doc04Flat: string;
  match: RegExpMatchArray;
  val: number;
  tolerance: number;
  otherAnalyteSpecs: DigitalAnalyteSpec[];
}): boolean {
  const { doc04Flat, match, val, tolerance, otherAnalyteSpecs } = params;
  const start = match.index ?? 0;
  const winStart = Math.max(0, start - 20);
  let after = doc04Flat.slice(start + match[0].length, start + match[0].length + 75);
  const nextOtherIdx = findNextOtherIndex(after, otherAnalyteSpecs);
  if (nextOtherIdx > 3) after = after.slice(0, nextOtherIdx);
  const before = doc04Flat.slice(winStart, start);
  const localRow = `${before} ${after}`;

  for (const hit of localRow.matchAll(MEASURED_UNIT_RX)) {
    const hitIdx = hit.index ?? 0;
    if (isLimitOrNdMatch(localRow, hitIdx, hit[0].length)) continue;
    if (
      hitIdx < before.length &&
      hitBelongsToPrecedingAnalyte(doc04Flat, winStart + hitIdx, otherAnalyteSpecs)
    ) {
      continue;
    }
    const numVal = Number(hit[1]);
    if (!Number.isFinite(numVal)) continue;
    const normalizedUgKg = hit[4] || hit[5] ? numVal * 1000 : numVal;
    if (Math.abs(normalizedUgKg - val) <= tolerance) return true;
  }
  return false;
}

/** Verifies that a model-reported reading on a digital Doc 04 genuinely traces to Doc 04's own extracted text. */
export function hasDoc04DigitalContentTrace(params: {
  doc04Flat: string;
  canon: CanonicalAnalyteKey;
  status: string | undefined;
  val: number;
  detAnalytesMap: Record<CanonicalAnalyteKey, number>;
  detGlobalNdOk: boolean;
}): boolean {
  const { doc04Flat, canon, status, val, detAnalytesMap, detGlobalNdOk } = params;
  if (!doc04Flat) return false;
  const spec = DIGITAL_DOC04_ANALYTE_SPECS.find((s) => s.key === canon);
  if (!spec) return false;
  const hasAnalyteMention = spec.testRx.test(doc04Flat);
  if (!hasAnalyteMention && !detGlobalNdOk) return false;

  const otherAnalyteSpecs = DIGITAL_DOC04_ANALYTE_SPECS.filter(
    (s) => s.key !== canon && !(isNitroKey(canon) && s.isNitro)
  );
  const analyteMatches = Array.from(doc04Flat.matchAll(spec.globalRx));

  if (status === "nd" || (val === 0 && status !== "numeric")) {
    if (readAnalyteRecord(detAnalytesMap, canon) > 0) return false;
    if (!hasAnalyteMention) return detGlobalNdOk;
    return (
      analyteMatches.some((match) =>
        hasNdEvidenceNearMatch({ doc04Flat, match, canon, otherAnalyteSpecs })
      ) || detGlobalNdOk
    );
  }

  if (!hasAnalyteMention) return false;
  const tolerance = Math.max(1e-6, val * 1e-4);
  return analyteMatches.some((match) =>
    hasNumericEvidenceNearMatch({ doc04Flat, match, val, tolerance, otherAnalyteSpecs })
  );
}

function parseFieldSingleDateIso(rawSegment: string): string | undefined {
  const std = normalizeDateToIso(rawSegment);
  if (std) return std;
  const monFirst = rawSegment.match(
    /(?<!\d)([A-Za-z]{3,9})[\s,-]+(\d{1,2})(?:st|nd|rd|th)?[\s,]+(20\d{2})(?!\d)/i
  );
  if (!monFirst) return undefined;
  return normalizeDateToIso(`${monFirst[2]} ${monFirst[1]} ${monFirst[3]}`);
}

const DATE_STOP_BOUNDARY_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:sample\s+collection|sample\s+collected|sample\s+date|sampled|sampling|collection)\b/i,
  /\b(?:certificate\s+no|certificate\s+id|certificate\s+issue|issued\s+date|issued\s+on|issue\s+date|issued)\b/i,
  /\b(?:certified\s+date|certified\s+on|certified|date\s+of\s+issue|date\s+of\s+sampling|report\s+date|report\s+no)\b/i,
  /\b(?:harvest|planned|actual|lot|pond|farm|species|quantity|biomass|weight|net|gross)\b/i,
  /\b(?:testing\s+lab|laboratory|analyte|parameter|method|limit|mrl|status)\b/i,
  /[|;\r\n]/,
];

function findEarliestDateStopIndex(slice: string): number {
  let earliest = -1;
  for (const rx of DATE_STOP_BOUNDARY_PATTERNS) {
    const hit = rx.exec(slice);
    if (hit && (earliest < 0 || hit.index < earliest)) earliest = hit.index;
  }
  return earliest;
}

/** Verifies digital text explicitly prints `isoDate` inside the matching field before the next label. */
export function hasDigitalFieldDateTrace(flatText: string, labelRx: RegExp, isoDate: string): boolean {
  if (!flatText || !isoDate) return false;
  for (const lbl of flatText.matchAll(labelRx)) {
    const start = (lbl.index ?? 0) + lbl[0].length;
    let slice = flatText.slice(start, start + 55);
    const stopIdx = findEarliestDateStopIndex(slice);
    if (stopIdx >= 0) slice = slice.slice(0, stopIdx);
    if (parseFieldSingleDateIso(slice) === isoDate) return true;
  }
  return false;
}
