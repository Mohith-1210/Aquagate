import type { CanonicalAnalyteKey } from "@/lib/extraction/deterministic-parser";
import {
  hasDoc04DigitalContentTrace,
  normalizeGeminiKey,
  updateMaxAnalyteRecord,
} from "@/lib/extraction/doc04-trace-verifier";
import type { GeminiParsedResponse } from "@/lib/extraction/gemini-ocr-client";
import type { Tier1ExtractedDoc } from "@/lib/extraction/pdf-text-tier1";
import type { ExtractedAnalyte } from "@/types/audit";

export {
  hydrateInputsAndClaimsFromServer,
  reconcileDocumentClaims,
  reconcileInputUsages,
} from "@/lib/extraction/claim-input-reconciler";

type GeminiLabItem = NonNullable<GeminiParsedResponse["labAnalytesUgKg"]>[number];

function matchesBasePath(srcNorm: string, doc04Base: string): boolean {
  if (!srcNorm) return false;
  return srcNorm === doc04Base || srcNorm.endsWith(`/${doc04Base}`) || doc04Base.endsWith(`/${srcNorm}`);
}

function itemMatchesDoc04Boundary(
  item: GeminiLabItem,
  doc04Id: string,
  doc04Base: string,
  nonDoc04Names: Set<string>
): boolean {
  const cleanStr = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : "");
  const docIdNorm = cleanStr(item.docId);
  const slotNorm = cleanStr(item.sourceSlot);
  const srcNorm = cleanStr(item.sourceFile);

  if (/^doc-\d+$/.test(docIdNorm) && doc04Id && docIdNorm !== doc04Id) return false;
  if (slotNorm && slotNorm !== "mpeda_epht") return false;
  const pathMatch = matchesBasePath(srcNorm, doc04Base);
  if (srcNorm && !pathMatch && nonDoc04Names.has(srcNorm)) return false;

  const boundById = Boolean(doc04Id) && docIdNorm === doc04Id;
  const boundBySlot = !nonDoc04Names.has(doc04Base) && slotNorm === "mpeda_epht";
  const matchedFilename = Boolean(srcNorm) && !nonDoc04Names.has(srcNorm) && pathMatch;
  return boundById || boundBySlot || matchedFilename;
}

function parseValidatedReadingValue(item: GeminiLabItem): { hasFiniteVal: boolean; val: number; rawStatus?: string } | null {
  const rawStatus = typeof item.readingStatus === "string" ? item.readingStatus.trim().toLowerCase() : undefined;
  if (rawStatus === "unreadable") return null;
  if (rawStatus !== undefined && rawStatus !== "nd" && rawStatus !== "numeric") return null;

  const rawNum = item.measuredUgKg;
  const isFinitePos = typeof rawNum === "number" && Number.isFinite(rawNum) && rawNum >= 0;
  if (rawStatus === "nd") {
    if (rawNum !== null && rawNum !== undefined && rawNum !== 0) return null;
  } else if (!isFinitePos) {
    return null;
  }

  return { hasFiniteVal: isFinitePos, val: isFinitePos ? rawNum : 0, rawStatus };
}

function extractGeminiItemCanonKey(item: GeminiLabItem): CanonicalAnalyteKey | null {
  if (!item || typeof item !== "object") return null;
  const rawKey = typeof item.key === "string" ? item.key : typeof item.name === "string" ? item.name : "";
  return normalizeGeminiKey(rawKey);
}

function applySingleGeminiLabItem(
  item: GeminiLabItem,
  opts: {
    doc04Id: string;
    doc04Base: string;
    nonDoc04Names: Set<string>;
    doc04IsScanned: boolean;
    checkDigitalTrace: boolean;
    doc04Flat: string;
    detAnalytesMap: Record<CanonicalAnalyteKey, number>;
    detGlobalNdSummary: boolean;
  },
  mergedAnalytesMap: Record<CanonicalAnalyteKey, number>,
  geminiExplicitKeys: Set<CanonicalAnalyteKey>
): boolean {
  const canon = extractGeminiItemCanonKey(item);
  if (!canon) return false;
  if (!opts.doc04IsScanned && !itemMatchesDoc04Boundary(item, opts.doc04Id, opts.doc04Base, opts.nonDoc04Names)) return false;

  const reading = parseValidatedReadingValue(item);
  if (!reading) return false;
  if (
    opts.checkDigitalTrace &&
    !hasDoc04DigitalContentTrace(opts.doc04Flat, canon, reading.rawStatus, reading.val, opts.detAnalytesMap, opts.detGlobalNdSummary)
  ) {
    return false;
  }

  if (reading.hasFiniteVal) updateMaxAnalyteRecord(mergedAnalytesMap, canon, reading.val);
  const isExplicit = item.explicitlyPrinted === true && (reading.hasFiniteVal || reading.rawStatus === "nd");
  if (isExplicit) geminiExplicitKeys.add(canon);
  return isExplicit || (reading.hasFiniteVal && reading.val > 0);
}

/** Reconciles Gemini lab readings against Doc 04 identity boundaries and digital text traces. */
export function reconcileLabAnalytesFromGemini(params: {
  labCandidateSource: GeminiParsedResponse | null;
  detAnalytesMap: Record<CanonicalAnalyteKey, number>;
  doc04: Tier1ExtractedDoc | undefined;
  doc04Id: string;
  doc04Name: string;
  doc04Flat: string;
  doc04IsScanned: boolean;
  nonDoc04Names: Set<string>;
  detGlobalNdSummary: boolean;
}): {
  mergedAnalytesMap: Record<CanonicalAnalyteKey, number>;
  geminiExplicitKeys: Set<CanonicalAnalyteKey>;
  geminiFoundLabEvidence: boolean;
} {
  const { labCandidateSource, detAnalytesMap, doc04, doc04Id, doc04Name, doc04Flat, doc04IsScanned, nonDoc04Names, detGlobalNdSummary } = params;
  const mergedAnalytesMap: Record<CanonicalAnalyteKey, number> = { ...detAnalytesMap };
  const geminiExplicitKeys = new Set<CanonicalAnalyteKey>();
  let geminiFoundLabEvidence = false;
  const doc04Base = doc04Name.trim().toLowerCase();
  const checkDigitalTrace = !doc04IsScanned && Boolean(doc04?.isDigitalText);

  for (const item of labCandidateSource?.labAnalytesUgKg ?? []) {
    const found = applySingleGeminiLabItem(
      item,
      { doc04Id, doc04Base, nonDoc04Names, doc04IsScanned, checkDigitalTrace, doc04Flat, detAnalytesMap, detGlobalNdSummary },
      mergedAnalytesMap,
      geminiExplicitKeys
    );
    if (found) geminiFoundLabEvidence = true;
  }

  mergedAnalytesMap.nitrofurans = Math.max(
    mergedAnalytesMap.nitrofurans,
    mergedAnalytesMap.aoz,
    mergedAnalytesMap.amoz,
    mergedAnalytesMap.ahd,
    mergedAnalytesMap.sem
  );

  return { mergedAnalytesMap, geminiExplicitKeys, geminiFoundLabEvidence };
}

/** Builds normalized `ExtractedAnalyte[]` output rows from reconciled values. */
export function buildFinalLabAnalytes(
  mergedAnalytesMap: Record<CanonicalAnalyteKey, number>,
  detLabAnalytes: ExtractedAnalyte[],
  geminiExplicitKeys: Set<CanonicalAnalyteKey>,
  doc04Name: string
): ExtractedAnalyte[] {
  const detExplicit = (key: string) => detLabAnalytes.find((a) => a.key === key)?.explicitlyPrinted ?? false;
  const rows: ExtractedAnalyte[] = [
    {
      key: "chloramphenicol",
      name: "Chloramphenicol",
      measuredUgKg: mergedAnalytesMap.chloramphenicol,
      explicitlyPrinted: detExplicit("chloramphenicol") || geminiExplicitKeys.has("chloramphenicol") || mergedAnalytesMap.chloramphenicol > 0,
      sourceFile: doc04Name,
      pageCitation: `${doc04Name} · Lab Residue Table`,
    },
    {
      key: "aoz",
      name: "Nitrofurans (AOZ/AMOZ/AHD/SEM)",
      measuredUgKg: mergedAnalytesMap.nitrofurans,
      explicitlyPrinted: detExplicit("aoz") || geminiExplicitKeys.has("nitrofurans") || geminiExplicitKeys.has("aoz") || mergedAnalytesMap.nitrofurans > 0,
      sourceFile: doc04Name,
      pageCitation: `${doc04Name} · Lab Residue Table`,
    },
    {
      key: "malachite_green",
      name: "Malachite Green / LMG",
      measuredUgKg: mergedAnalytesMap.malachite_green,
      explicitlyPrinted: detExplicit("malachite_green") || geminiExplicitKeys.has("malachite_green") || mergedAnalytesMap.malachite_green > 0,
      sourceFile: doc04Name,
      pageCitation: `${doc04Name} · Lab Residue Table`,
    },
    {
      key: "oxytetracycline",
      name: "Oxytetracycline",
      measuredUgKg: mergedAnalytesMap.oxytetracycline,
      explicitlyPrinted: detExplicit("oxytetracycline") || geminiExplicitKeys.has("oxytetracycline") || mergedAnalytesMap.oxytetracycline > 0,
      sourceFile: doc04Name,
      pageCitation: `${doc04Name} · Lab Residue Table`,
    },
  ];
  const extras: Array<[CanonicalAnalyteKey, string, number]> = [
    ["enrofloxacin", "Enrofloxacin", mergedAnalytesMap.enrofloxacin],
    ["ciprofloxacin", "Ciprofloxacin", mergedAnalytesMap.ciprofloxacin],
    ["sulfonamides", "Sulfonamides", mergedAnalytesMap.sulfonamides],
  ];
  for (const [key, label, val] of extras) {
    if (val > 0) {
      rows.push({
        key,
        name: label,
        measuredUgKg: val,
        explicitlyPrinted: true,
        sourceFile: doc04Name,
        pageCitation: `${doc04Name} · Lab Residue Table`,
      });
    }
  }
  return rows;
}
