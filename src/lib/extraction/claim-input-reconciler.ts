import {
  addDaysIso,
  canonicalizeInputSubstanceName,
  extractCanonicalInputSubstanceNames,
  normalizeDateToIso,
} from "@/lib/extraction/deterministic-parser";
import type { GeminiParsedResponse } from "@/lib/extraction/gemini-ocr-client";
import type { Tier1ExtractedDoc } from "@/lib/extraction/pdf-text-tier1";
import type { DocumentClaimRecord, ExtractedInputUsage, MandatoryDocKey } from "@/types/audit";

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

function inputDedupeKey(name: string, dateKey: string, dosage?: string | null): string {
  const canonName = canonicalizeInputSubstanceName(name).toLowerCase();
  const dosagePart = typeof dosage === "string" ? dosage.trim().toLowerCase() : "";
  return `${canonName}::${dateKey}${dosagePart ? `::${dosagePart}` : ""}`;
}

function mergeVerifiedWd(
  prevWd: number | undefined,
  prevVerified: boolean | undefined,
  nextWd: number | undefined,
  nextVerified: boolean | undefined
): { withdrawalDays: number | undefined; withdrawalDaysVerified: boolean } {
  if (prevVerified && nextVerified) {
    return { withdrawalDays: Math.max(prevWd ?? 0, nextWd ?? 0) || prevWd || nextWd, withdrawalDaysVerified: true };
  }
  if (nextVerified) return { withdrawalDays: nextWd, withdrawalDaysVerified: true };
  if (prevVerified) return { withdrawalDays: prevWd, withdrawalDaysVerified: true };
  return { withdrawalDays: nextWd ?? prevWd, withdrawalDaysVerified: false };
}

function addDeterministicInputRow(
  inp: ExtractedInputUsage,
  harvestDate: string,
  harvestDateVerified: boolean,
  mergedInputs: Map<string, ExtractedInputUsage>
): void {
  const canResolveRel =
    inp.applicationDateVerified === false && harvestDateVerified && typeof inp.relativeDaysBeforeHarvest === "number";
  const resolved = canResolveRel
    ? { ...inp, applicationDate: addDaysIso(harvestDate, -(inp.relativeDaysBeforeHarvest ?? 0)), applicationDateVerified: true }
    : inp;
  const relTag = typeof resolved.relativeDaysBeforeHarvest === "number" ? `:rel-${resolved.relativeDaysBeforeHarvest}` : "";
  const dateKey = resolved.applicationDateVerified === false ? `unverified${relTag}` : resolved.applicationDate;
  const key = inputDedupeKey(resolved.name, dateKey, resolved.dosage);
  const prev = mergedInputs.get(key);

  mergedInputs.set(
    key,
    prev
      ? {
          ...prev,
          ...resolved,
          dosage: prev.dosage ?? resolved.dosage,
          ...mergeVerifiedWd(prev.withdrawalDays, prev.withdrawalDaysVerified, resolved.withdrawalDays, resolved.withdrawalDaysVerified),
        }
      : resolved
  );
}

function findSingleCompatiblePlaceholder(
  mergedInputs: Map<string, ExtractedInputUsage>,
  nameLower: string,
  parsedGeminiAppDate: string | undefined,
  cleanDosage: string | undefined
) {
  if (!parsedGeminiAppDate) return undefined;
  const prefix = `${nameLower}::unverified`;
  const cleanLower = cleanDosage?.trim().toLowerCase() ?? "";
  const matches = Array.from(mergedInputs.entries()).filter(
    ([k, v]) =>
      (k === prefix || k.startsWith(`${prefix}:`)) &&
      (!v.dosage || !cleanLower || v.dosage.trim().toLowerCase() === cleanLower)
  );
  return matches.length === 1 ? matches[0] : undefined;
}

function hasDigitalVerifiedEntry(
  mergedInputs: Map<string, ExtractedInputUsage>,
  nameLower: string,
  cleanDosage: string | undefined
): boolean {
  const cleanLower = cleanDosage?.trim().toLowerCase() ?? "";
  return Array.from(mergedInputs.values()).some(
    (v) =>
      canonicalizeInputSubstanceName(v.name).toLowerCase() === nameLower &&
      v.applicationDateVerified !== false &&
      (!cleanLower || !v.dosage || v.dosage.trim().toLowerCase() === cleanLower)
  );
}

function upgradeExistingInputRow(
  mergedInputs: Map<string, ExtractedInputUsage>,
  key: string,
  existing: ExtractedInputUsage,
  parsedGeminiAppDate: string | undefined,
  gWdVal: number | undefined,
  hasGeminiWd: boolean
): void {
  const shouldUpgradeDate = !existing.applicationDateVerified && Boolean(parsedGeminiAppDate);
  const mergedWd = mergeVerifiedWd(existing.withdrawalDays, existing.withdrawalDaysVerified, gWdVal, hasGeminiWd);
  const wdChanged =
    mergedWd.withdrawalDays !== existing.withdrawalDays ||
    mergedWd.withdrawalDaysVerified !== existing.withdrawalDaysVerified;
  if (!shouldUpgradeDate && !wdChanged) return;

  mergedInputs.set(key, {
    ...existing,
    applicationDate: shouldUpgradeDate && parsedGeminiAppDate ? parsedGeminiAppDate : existing.applicationDate,
    applicationDateVerified: existing.applicationDateVerified || Boolean(parsedGeminiAppDate),
    ...mergedWd,
  });
}

function mergeSingleGeminiSubstance(params: {
  canonName: string;
  parsedGeminiAppDate: string | undefined;
  cleanDosage: string | undefined;
  gWdVal: number | undefined;
  hasGeminiWd: boolean;
  sourceFile: string;
  pageCitation: string;
  harvestDate: string;
  inputDocIsDigital: boolean;
  mergedInputs: Map<string, ExtractedInputUsage>;
}): void {
  const { canonName, parsedGeminiAppDate, cleanDosage, gWdVal, hasGeminiWd, harvestDate, inputDocIsDigital, mergedInputs } = params;
  const key = inputDedupeKey(canonName, parsedGeminiAppDate ?? "unverified", cleanDosage);
  const existing = mergedInputs.get(key);
  const nameLower = canonName.toLowerCase();

  if (!parsedGeminiAppDate && inputDocIsDigital && hasDigitalVerifiedEntry(mergedInputs, nameLower, cleanDosage)) {
    return;
  }
  const placeholderEntry = !existing
    ? findSingleCompatiblePlaceholder(mergedInputs, nameLower, parsedGeminiAppDate, cleanDosage)
    : undefined;

  if (placeholderEntry && parsedGeminiAppDate) {
    const [phKey, phVal] = placeholderEntry;
    mergedInputs.delete(phKey);
    mergedInputs.set(key, {
      ...phVal,
      name: canonName,
      applicationDate: parsedGeminiAppDate,
      applicationDateVerified: true,
      dosage: cleanDosage ?? phVal.dosage,
      ...mergeVerifiedWd(phVal.withdrawalDays, phVal.withdrawalDaysVerified, gWdVal, hasGeminiWd),
    });
    return;
  }

  if (!existing) {
    mergedInputs.set(key, {
      name: canonName,
      applicationDate: parsedGeminiAppDate ?? harvestDate,
      applicationDateVerified: Boolean(parsedGeminiAppDate),
      dosage: cleanDosage,
      withdrawalDays: gWdVal,
      withdrawalDaysVerified: hasGeminiWd,
      sourceFile: params.sourceFile,
      pageCitation: params.pageCitation,
    });
    return;
  }

  upgradeExistingInputRow(mergedInputs, key, existing, parsedGeminiAppDate, gWdVal, hasGeminiWd);
}

function processSingleGeminiInputItem(
  gInp: NonNullable<GeminiParsedResponse["inputsUsed"]>[number],
  harvestDate: string,
  inputDocIsDigital: boolean,
  mergedInputs: Map<string, ExtractedInputUsage>
): void {
  if (!gInp?.name || typeof gInp.name !== "string") return;
  const canonNames = extractCanonicalInputSubstanceNames(gInp.name);
  if (canonNames.length === 0) return;
  const parsedGeminiAppDate = normalizeDateToIso(typeof gInp.applicationDate === "string" ? gInp.applicationDate : undefined);
  const cleanDosage = typeof gInp.dosage === "string" && gInp.dosage.trim().length > 0 ? gInp.dosage.trim() : undefined;
  const hasGeminiWd = typeof gInp.withdrawalDays === "number" && Number.isFinite(gInp.withdrawalDays) && gInp.withdrawalDays > 0;
  const gWdVal = hasGeminiWd && typeof gInp.withdrawalDays === "number" ? gInp.withdrawalDays : undefined;
  const sourceFile = typeof gInp.sourceFile === "string" ? gInp.sourceFile : "03_Farm_Input_Medicine_Log.pdf";
  const pageCitation = typeof gInp.pageCitation === "string" ? gInp.pageCitation : "Input Log · Extracted";

  for (const canonName of canonNames) {
    mergeSingleGeminiSubstance({
      canonName,
      parsedGeminiAppDate,
      cleanDosage,
      gWdVal,
      hasGeminiWd,
      sourceFile,
      pageCitation,
      harvestDate,
      inputDocIsDigital,
      mergedInputs,
    });
  }
}

/** Merges deterministic Doc 03 inputs with Gemini OCR extraction preserving dates and longest verified WDs. */
export function reconcileInputUsages(params: {
  detInputs: ExtractedInputUsage[];
  gemini: GeminiParsedResponse | null;
  harvestDate: string;
  harvestDateVerified: boolean;
  inputDocIsDigital: boolean;
}): ExtractedInputUsage[] {
  const mergedInputs = new Map<string, ExtractedInputUsage>();
  for (const inp of params.detInputs) {
    addDeterministicInputRow(inp, params.harvestDate, params.harvestDateVerified, mergedInputs);
  }
  for (const gInp of params.gemini?.inputsUsed ?? []) {
    processSingleGeminiInputItem(gInp, params.harvestDate, params.inputDocIsDigital, mergedInputs);
  }
  return Array.from(mergedInputs.values());
}

function normalizeGeminiFarmId(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const up = raw.trim().toUpperCase();
  return !up || up === "UNSPECIFIED" || up === "UNSPECIFIED-FARM-ID" || up === "NULL" ? undefined : up;
}

function matchIdxByDocId(
  claimsList: DocumentClaimRecord[],
  gc: NonNullable<GeminiParsedResponse["documentClaims"]>[number]
): number {
  const docIdRaw = typeof gc.docId === "string" ? gc.docId.trim().toLowerCase() : "";
  const docIdMatch = docIdRaw.match(/^doc-(\d+)$/);
  if (!docIdMatch) return -1;
  const idx = Number(docIdMatch[1]) - 1;
  return idx >= 0 && idx < claimsList.length && claimsList.at(idx)?.docType === gc.docType ? idx : -1;
}

function findTargetClaimIdx(
  claimsList: DocumentClaimRecord[],
  gc: NonNullable<GeminiParsedResponse["documentClaims"]>[number],
  mergedIndices: Set<number>
): number {
  const byDocId = matchIdxByDocId(claimsList, gc);
  if (byDocId >= 0) return byDocId;

  const rawLower = typeof gc.fileName === "string" ? gc.fileName.trim().toLowerCase() : "";
  if (rawLower) {
    const byName = claimsList
      .map((c, idx) => ({ c, idx }))
      .filter((x) => x.c.docType === gc.docType && x.c.fileName.trim().toLowerCase() === rawLower);
    if (byName.length === 1 && byName[0]) return byName[0].idx;
    if (byName.length > 1) return byName.find((x) => !mergedIndices.has(x.idx))?.idx ?? -1;
  }

  const sameType = claimsList.map((c, idx) => ({ c, idx })).filter((x) => x.c.docType === gc.docType);
  return sameType.length === 1 && sameType[0] ? sameType[0].idx : -1;
}

function resolveClaimTextAttr(
  detVerified: boolean | undefined,
  existingVal: string | undefined,
  geminiVal: string | undefined
): { value: string | undefined; verified: boolean } {
  if (detVerified === true && Boolean(existingVal?.trim())) {
    return { value: existingVal, verified: true };
  }
  return { value: geminiVal || existingVal, verified: Boolean(geminiVal) };
}

function mergeClaimFields(
  existing: DocumentClaimRecord,
  gc: NonNullable<GeminiParsedResponse["documentClaims"]>[number]
): DocumentClaimRecord {
  const cleanUpper = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().toUpperCase() : undefined);
  const cleanStr = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

  const farm = resolveClaimTextAttr(existing.farmIdFromText, existing.farmId, normalizeGeminiFarmId(gc.farmId));
  const pond = resolveClaimTextAttr(existing.pondFromText, existing.pondNumber, cleanUpper(gc.pondNumber));
  const lot = resolveClaimTextAttr(existing.lotFromText, existing.lotId, cleanUpper(gc.lotId));
  const species = resolveClaimTextAttr(existing.speciesFromText, existing.species, cleanStr(gc.species));

  return {
    docType: existing.docType,
    fileName: existing.fileName || cleanStr(gc.fileName) || `${gc.docType}.pdf`,
    farmId: farm.value,
    farmIdFromText: farm.verified,
    pondNumber: pond.value,
    pondFromText: pond.verified,
    lotId: lot.value,
    lotFromText: lot.verified,
    species: species.value,
    speciesFromText: species.verified,
    documentDate: existing.documentDate || normalizeDateToIso(gc.documentDate ?? undefined),
  };
}

/** Merges Gemini per-file documentClaims strictly within uploaded slot boundaries. */
export function reconcileDocumentClaims(
  detClaims: DocumentClaimRecord[],
  tier1Docs: Tier1ExtractedDoc[],
  gemini: GeminiParsedResponse | null
): DocumentClaimRecord[] {
  let claimsList: DocumentClaimRecord[] = detClaims.map((c) => ({ ...c }));
  const uploadedDocTypes = new Set<MandatoryDocKey>(tier1Docs.map((d) => d.docType));
  if (!gemini || !Array.isArray(gemini.documentClaims)) return claimsList;

  const mergedIndices = new Set<number>();
  for (const gc of gemini.documentClaims) {
    if (!gc || typeof gc.docType !== "string" || !uploadedDocTypes.has(gc.docType as MandatoryDocKey)) continue;
    const targetIdx = findTargetClaimIdx(claimsList, gc, mergedIndices);
    const existing = targetIdx >= 0 ? claimsList.at(targetIdx) : undefined;
    if (!existing) continue;
    mergedIndices.add(targetIdx);
    const mergedClaim = mergeClaimFields(existing, gc);
    claimsList = claimsList.map((c, idx) => (idx === targetIdx ? mergedClaim : c));
  }
  return claimsList;
}
