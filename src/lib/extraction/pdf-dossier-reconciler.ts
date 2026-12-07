import type { CanonicalAnalyteKey } from "@/lib/extraction/deterministic-parser";
import {
  hasDoc04DigitalContentTrace,
  normalizeGeminiKey,
  updateMaxAnalyteRecord,
} from "@/lib/extraction/doc04-trace-verifier";
import type { GeminiParsedResponse } from "@/lib/extraction/gemini-ocr-client";
import type { Tier1ExtractedDoc } from "@/lib/extraction/pdf-text-tier1";
import type { ExtractedAnalyte, MandatoryDocKey } from "@/types/audit";

export { reconcileDocumentClaims, reconcileInputUsages } from "@/lib/extraction/claim-input-reconciler";

function buildFileIndex(tier1Docs: Tier1ExtractedDoc[]) {
  const serverFileByDocId = new Map<string, { fileName: string; docType: MandatoryDocKey }>(
    tier1Docs.map((d, idx) => [`doc-${idx + 1}`, { fileName: d.file.name, docType: d.docType }])
  );
  const filesBySlot = new Map<MandatoryDocKey, string[]>();
  for (const d of tier1Docs) {
    const list = filesBySlot.get(d.docType) ?? [];
    list.push(d.file.name);
    filesBySlot.set(d.docType, list);
  }
  return { serverFileByDocId, filesBySlot };
}

function hydrateClaimRecord(
  c: NonNullable<GeminiParsedResponse["documentClaims"]>[number],
  serverFileByDocId: Map<string, { fileName: string; docType: MandatoryDocKey }>,
  filesBySlot: Map<MandatoryDocKey, string[]>
): void {
  const docIdNorm = typeof c.docId === "string" ? c.docId.trim().toLowerCase() : "";
  const byId = docIdNorm ? serverFileByDocId.get(docIdNorm) : undefined;
  if (byId && byId.docType === c.docType) {
    c.fileName = byId.fileName;
    return;
  }
  const slotFiles = c.docType ? (filesBySlot.get(c.docType as MandatoryDocKey) ?? []) : [];
  if (slotFiles.length === 1) {
    c.fileName = slotFiles[0];
    return;
  }
  const rawName = typeof c.fileName === "string" ? c.fileName.trim().toLowerCase() : "";
  const exactMatches = slotFiles.filter((f) => f.trim().toLowerCase() === rawName);
  c.fileName = exactMatches.length === 1 ? exactMatches[0] : "";
}

function hydrateInputRecord(
  inp: NonNullable<GeminiParsedResponse["inputsUsed"]>[number],
  serverFileByDocId: Map<string, { fileName: string; docType: MandatoryDocKey }>,
  inputFiles: string[]
): void {
  const docIdNorm = typeof inp.docId === "string" ? inp.docId.trim().toLowerCase() : "";
  const byId = docIdNorm ? serverFileByDocId.get(docIdNorm) : undefined;
  if (byId) {
    inp.sourceFile = byId.fileName;
    return;
  }
  if (inputFiles.length === 1 && inputFiles[0]) {
    inp.sourceFile = inputFiles[0];
    return;
  }
  if (typeof inp.sourceFile === "string") {
    const rawLower = inp.sourceFile.trim().toLowerCase();
    const match = inputFiles.find((f) => f.trim().toLowerCase() === rawLower);
    inp.sourceFile = match ?? inputFiles[0] ?? "03_Farm_Input_Medicine_Log.pdf";
    return;
  }
  inp.sourceFile = inputFiles[0] ?? "03_Farm_Input_Medicine_Log.pdf";
}

/** Re-binds Gemini document claims and input logs to authoritative server-side filenames. */
export function hydrateInputsAndClaimsFromServer(
  resp: GeminiParsedResponse | null,
  tier1Docs: Tier1ExtractedDoc[]
): void {
  if (!resp) return;
  const { serverFileByDocId, filesBySlot } = buildFileIndex(tier1Docs);

  if (Array.isArray(resp.documentClaims)) {
    for (const c of resp.documentClaims) {
      if (c && typeof c === "object") hydrateClaimRecord(c, serverFileByDocId, filesBySlot);
    }
  }
  if (Array.isArray(resp.inputsUsed)) {
    const inputFiles = filesBySlot.get("input_log") ?? [];
    for (const inp of resp.inputsUsed) {
      if (inp && typeof inp === "object") hydrateInputRecord(inp, serverFileByDocId, inputFiles);
    }
  }
}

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

function parseValidatedReadingValue(
  item: GeminiLabItem
): { hasFiniteVal: boolean; val: number; rawStatus?: string } | null {
  const rawStatus =
    typeof item.readingStatus === "string" ? item.readingStatus.trim().toLowerCase() : undefined;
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

function detectAnalyteDisagreement(
  canon: CanonicalAnalyteKey,
  detVal: number,
  reading: { hasFiniteVal: boolean; val: number; rawStatus?: string }
): string | null {
  if (detVal > 0 && (reading.val < detVal * 0.99 || reading.rawStatus === "nd")) {
    return `Doc 04 ${canon}: Deterministic parser read ${detVal.toFixed(2)} µg/kg while Gemini reported ${reading.val.toFixed(2)} µg/kg (${reading.rawStatus ?? "numeric"}) — retained stricter ${detVal.toFixed(2)} µg/kg`;
  }
  if (detVal === 0 && reading.val > 0) {
    return `Doc 04 ${canon}: Gemini reported ${reading.val.toFixed(2)} µg/kg vs deterministic 0.00 µg/kg — flagged for QA review`;
  }
  return null;
}

function recordAnalyteDisagreement(
  canon: CanonicalAnalyteKey,
  detAnalytesMap: Record<CanonicalAnalyteKey, number>,
  reading: { hasFiniteVal: boolean; val: number; rawStatus?: string },
  disagreements: string[]
): void {
  const detVal = new Map<string, number>(Object.entries(detAnalytesMap)).get(canon) ?? 0;
  const conflictMsg = detectAnalyteDisagreement(canon, detVal, reading);
  if (conflictMsg && !disagreements.includes(conflictMsg)) disagreements.push(conflictMsg);
}

function passesDoc04ContentGates(
  item: GeminiLabItem,
  canon: CanonicalAnalyteKey,
  reading: { val: number; rawStatus?: string },
  opts: {
    doc04Id: string;
    doc04Base: string;
    nonDoc04Names: Set<string>;
    doc04IsScanned: boolean;
    checkDigitalTrace: boolean;
    doc04Flat: string;
    detAnalytesMap: Record<CanonicalAnalyteKey, number>;
    detGlobalNdSummary: boolean;
  }
): boolean {
  if (
    !opts.doc04IsScanned &&
    !itemMatchesDoc04Boundary(item, opts.doc04Id, opts.doc04Base, opts.nonDoc04Names)
  ) {
    return false;
  }
  return (
    !opts.checkDigitalTrace ||
    hasDoc04DigitalContentTrace(
      opts.doc04Flat,
      canon,
      reading.rawStatus,
      reading.val,
      opts.detAnalytesMap,
      opts.detGlobalNdSummary
    )
  );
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
  geminiExplicitKeys: Set<CanonicalAnalyteKey>,
  disagreements: string[]
): boolean {
  const canon = extractGeminiItemCanonKey(item);
  if (!canon) return false;
  const reading = parseValidatedReadingValue(item);
  if (!reading) return false;

  recordAnalyteDisagreement(canon, opts.detAnalytesMap, reading, disagreements);
  if (!passesDoc04ContentGates(item, canon, reading, opts)) return false;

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
  disagreements: string[];
} {
  const {
    labCandidateSource,
    detAnalytesMap,
    doc04,
    doc04Id,
    doc04Name,
    doc04Flat,
    doc04IsScanned,
    nonDoc04Names,
    detGlobalNdSummary,
  } = params;
  const mergedAnalytesMap: Record<CanonicalAnalyteKey, number> = { ...detAnalytesMap };
  const geminiExplicitKeys = new Set<CanonicalAnalyteKey>();
  const disagreements: string[] = [];
  let geminiFoundLabEvidence = false;
  const doc04Base = doc04Name.trim().toLowerCase();
  const checkDigitalTrace = !doc04IsScanned && Boolean(doc04?.isDigitalText);

  for (const item of labCandidateSource?.labAnalytesUgKg ?? []) {
    const found = applySingleGeminiLabItem(
      item,
      {
        doc04Id,
        doc04Base,
        nonDoc04Names,
        doc04IsScanned,
        checkDigitalTrace,
        doc04Flat,
        detAnalytesMap,
        detGlobalNdSummary,
      },
      mergedAnalytesMap,
      geminiExplicitKeys,
      disagreements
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

  return { mergedAnalytesMap, geminiExplicitKeys, geminiFoundLabEvidence, disagreements };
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
      explicitlyPrinted:
        detExplicit("chloramphenicol") ||
        geminiExplicitKeys.has("chloramphenicol") ||
        mergedAnalytesMap.chloramphenicol > 0,
      sourceFile: doc04Name,
      pageCitation: `${doc04Name} · Lab Residue Table`,
    },
    {
      key: "aoz",
      name: "Nitrofurans (AOZ/AMOZ/AHD/SEM)",
      measuredUgKg: mergedAnalytesMap.nitrofurans,
      explicitlyPrinted:
        detExplicit("aoz") ||
        geminiExplicitKeys.has("nitrofurans") ||
        geminiExplicitKeys.has("aoz") ||
        mergedAnalytesMap.nitrofurans > 0,
      sourceFile: doc04Name,
      pageCitation: `${doc04Name} · Lab Residue Table`,
    },
    {
      key: "malachite_green",
      name: "Malachite Green / LMG",
      measuredUgKg: mergedAnalytesMap.malachite_green,
      explicitlyPrinted:
        detExplicit("malachite_green") ||
        geminiExplicitKeys.has("malachite_green") ||
        mergedAnalytesMap.malachite_green > 0,
      sourceFile: doc04Name,
      pageCitation: `${doc04Name} · Lab Residue Table`,
    },
    {
      key: "oxytetracycline",
      name: "Oxytetracycline",
      measuredUgKg: mergedAnalytesMap.oxytetracycline,
      explicitlyPrinted:
        detExplicit("oxytetracycline") ||
        geminiExplicitKeys.has("oxytetracycline") ||
        mergedAnalytesMap.oxytetracycline > 0,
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
