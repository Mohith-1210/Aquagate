import {
  addDaysIso,
  canonicalizeInputSubstanceName,
  extractCanonicalInputSubstanceNames,
  normalizeDateToIso,
  type CanonicalAnalyteKey,
} from "@/lib/extraction/deterministic-parser";
import {
  hasDoc04DigitalContentTrace,
  normalizeGeminiKey,
  updateMaxAnalyteRecord,
} from "@/lib/extraction/doc04-trace-verifier";
import type { GeminiParsedResponse } from "@/lib/extraction/gemini-ocr-client";
import type { Tier1ExtractedDoc } from "@/lib/extraction/pdf-text-tier1";
import type {
  DocumentClaimRecord,
  ExtractedAnalyte,
  ExtractedInputUsage,
  MandatoryDocKey,
} from "@/types/audit";

/** Re-binds Gemini document claims and input logs to authoritative server-side filenames. */
export function hydrateInputsAndClaimsFromServer(
  resp: GeminiParsedResponse | null,
  tier1Docs: Tier1ExtractedDoc[]
): void {
  if (!resp) return;
  const serverFileByDocId = new Map<string, { fileName: string; docType: MandatoryDocKey }>(
    tier1Docs.map((d, idx) => [`doc-${idx + 1}`, { fileName: d.file.name, docType: d.docType }])
  );
  const filesBySlot = new Map<MandatoryDocKey, string[]>();
  for (const d of tier1Docs) {
    const list = filesBySlot.get(d.docType) ?? [];
    list.push(d.file.name);
    filesBySlot.set(d.docType, list);
  }

  if (Array.isArray(resp.documentClaims)) {
    for (const c of resp.documentClaims) {
      if (!c || typeof c !== "object") continue;
      const docIdNorm = typeof c.docId === "string" ? c.docId.trim().toLowerCase() : "";
      const byId = docIdNorm ? serverFileByDocId.get(docIdNorm) : undefined;
      if (byId && byId.docType === c.docType) {
        c.fileName = byId.fileName;
        continue;
      }
      const slotFiles = c.docType ? (filesBySlot.get(c.docType as MandatoryDocKey) ?? []) : [];
      if (slotFiles.length === 1) {
        c.fileName = slotFiles[0];
        continue;
      }
      const rawName = typeof c.fileName === "string" ? c.fileName.trim().toLowerCase() : "";
      const exactMatches = slotFiles.filter((f) => f.trim().toLowerCase() === rawName);
      c.fileName = exactMatches.length === 1 ? exactMatches[0] : "";
    }
  }

  if (Array.isArray(resp.inputsUsed)) {
    const inputFiles = filesBySlot.get("input_log") ?? [];
    for (const inp of resp.inputsUsed) {
      if (!inp || typeof inp !== "object") continue;
      const docIdNorm = typeof inp.docId === "string" ? inp.docId.trim().toLowerCase() : "";
      const byId = docIdNorm ? serverFileByDocId.get(docIdNorm) : undefined;
      if (byId) {
        inp.sourceFile = byId.fileName;
      } else if (inputFiles.length === 1 && inputFiles[0]) {
        inp.sourceFile = inputFiles[0];
      } else if (typeof inp.sourceFile === "string") {
        const match = inputFiles.find((f) => f.trim().toLowerCase() === inp.sourceFile?.trim().toLowerCase());
        inp.sourceFile = match ?? inputFiles[0] ?? "03_Farm_Input_Medicine_Log.pdf";
      } else {
        inp.sourceFile = inputFiles[0] ?? "03_Farm_Input_Medicine_Log.pdf";
      }
    }
  }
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
  let geminiFoundLabEvidence = false;
  const doc04Base = doc04Name.trim().toLowerCase();

  if (labCandidateSource && Array.isArray(labCandidateSource.labAnalytesUgKg)) {
    for (const item of labCandidateSource.labAnalytesUgKg) {
      if (!item || typeof item !== "object") continue;
      const canon = normalizeGeminiKey(
        typeof item.key === "string" ? item.key : typeof item.name === "string" ? item.name : ""
      );
      if (!canon) continue;

      if (!doc04IsScanned) {
        const docIdNorm = typeof item.docId === "string" ? item.docId.trim().toLowerCase() : "";
        const slotNorm = typeof item.sourceSlot === "string" ? item.sourceSlot.trim().toLowerCase() : "";
        const srcNorm = typeof item.sourceFile === "string" ? item.sourceFile.trim().toLowerCase() : "";

        if (/^doc-\d+$/.test(docIdNorm) && doc04Id && docIdNorm !== doc04Id) continue;
        if (slotNorm.length > 0 && slotNorm !== "mpeda_epht") continue;
        if (
          srcNorm.length > 0 &&
          srcNorm !== doc04Base &&
          !(srcNorm.endsWith(`/${doc04Base}`) || doc04Base.endsWith(`/${srcNorm}`)) &&
          nonDoc04Names.has(srcNorm)
        ) {
          continue;
        }
        const doc04HasCollidingName = nonDoc04Names.has(doc04Base);
        const boundByIdentity =
          (doc04Id.length > 0 && docIdNorm === doc04Id) ||
          (!doc04HasCollidingName && slotNorm === "mpeda_epht");
        const matchedDoc04Filename =
          srcNorm.length > 0 &&
          !nonDoc04Names.has(srcNorm) &&
          (srcNorm === doc04Base || srcNorm.endsWith(`/${doc04Base}`) || doc04Base.endsWith(`/${srcNorm}`));
        if (!boundByIdentity && !matchedDoc04Filename) continue;
      }

      const rawStatus =
        typeof item.readingStatus === "string" ? item.readingStatus.trim().toLowerCase() : undefined;
      if (rawStatus === "unreadable") continue;
      if (rawStatus !== undefined && rawStatus !== "nd" && rawStatus !== "numeric") continue;

      const rawNum = item.measuredUgKg;
      if (rawStatus === "nd") {
        if (rawNum !== null && rawNum !== undefined && rawNum !== 0) continue;
      } else if (typeof rawNum !== "number" || !Number.isFinite(rawNum) || rawNum < 0) {
        continue;
      }

      const hasFiniteVal = typeof rawNum === "number" && Number.isFinite(rawNum) && rawNum >= 0;
      const val = hasFiniteVal ? rawNum : 0;

      if (!doc04IsScanned && doc04?.isDigitalText) {
        if (
          !hasDoc04DigitalContentTrace(doc04Flat, canon, rawStatus, val, detAnalytesMap, detGlobalNdSummary)
        ) {
          continue;
        }
      }

      if (hasFiniteVal) updateMaxAnalyteRecord(mergedAnalytesMap, canon, val);
      if (item.explicitlyPrinted === true && (hasFiniteVal || rawStatus === "nd")) {
        geminiFoundLabEvidence = true;
        geminiExplicitKeys.add(canon);
      } else if (hasFiniteVal && val > 0) {
        geminiFoundLabEvidence = true;
      }
    }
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
    return {
      withdrawalDays: Math.max(prevWd ?? 0, nextWd ?? 0) || prevWd || nextWd,
      withdrawalDaysVerified: true,
    };
  }
  if (nextVerified) return { withdrawalDays: nextWd, withdrawalDaysVerified: true };
  if (prevVerified) return { withdrawalDays: prevWd, withdrawalDaysVerified: true };
  return { withdrawalDays: nextWd ?? prevWd, withdrawalDaysVerified: false };
}

/** Merges deterministic Doc 03 inputs with Gemini OCR extraction preserving dates and longest verified WDs. */
export function reconcileInputUsages(params: {
  detInputs: ExtractedInputUsage[];
  gemini: GeminiParsedResponse | null;
  harvestDate: string;
  harvestDateVerified: boolean;
  inputDocIsDigital: boolean;
}): ExtractedInputUsage[] {
  const { detInputs, gemini, harvestDate, harvestDateVerified, inputDocIsDigital } = params;
  const mergedInputs = new Map<string, ExtractedInputUsage>();

  for (const inp of detInputs) {
    const resolvedInp =
      inp.applicationDateVerified === false &&
      harvestDateVerified &&
      typeof inp.relativeDaysBeforeHarvest === "number"
        ? {
            ...inp,
            applicationDate: addDaysIso(harvestDate, -inp.relativeDaysBeforeHarvest),
            applicationDateVerified: true,
          }
        : inp;
    const dateKey =
      resolvedInp.applicationDateVerified === false
        ? `unverified${typeof resolvedInp.relativeDaysBeforeHarvest === "number" ? `:rel-${resolvedInp.relativeDaysBeforeHarvest}` : ""}`
        : resolvedInp.applicationDate;
    const key = inputDedupeKey(resolvedInp.name, dateKey, resolvedInp.dosage);
    const prev = mergedInputs.get(key);
    if (!prev) {
      mergedInputs.set(key, resolvedInp);
    } else {
      mergedInputs.set(key, {
        ...prev,
        ...resolvedInp,
        dosage: prev.dosage ?? resolvedInp.dosage,
        ...mergeVerifiedWd(
          prev.withdrawalDays,
          prev.withdrawalDaysVerified,
          resolvedInp.withdrawalDays,
          resolvedInp.withdrawalDaysVerified
        ),
      });
    }
  }

  if (gemini && Array.isArray(gemini.inputsUsed)) {
    for (const gInp of gemini.inputsUsed) {
      if (!gInp?.name || typeof gInp.name !== "string") continue;
      const canonNames = extractCanonicalInputSubstanceNames(gInp.name);
      if (canonNames.length === 0) continue;
      const parsedGeminiAppDate = normalizeDateToIso(
        typeof gInp.applicationDate === "string" ? gInp.applicationDate : undefined
      );
      const cleanDosage =
        typeof gInp.dosage === "string" && gInp.dosage.trim().length > 0 ? gInp.dosage.trim() : undefined;
      const hasGeminiWd =
        typeof gInp.withdrawalDays === "number" &&
        Number.isFinite(gInp.withdrawalDays) &&
        gInp.withdrawalDays > 0;
      const gWdVal = hasGeminiWd && typeof gInp.withdrawalDays === "number" ? gInp.withdrawalDays : undefined;

      for (const canonName of canonNames) {
        const key = inputDedupeKey(canonName, parsedGeminiAppDate ?? "unverified", cleanDosage);
        const existing = mergedInputs.get(key);
        const nameLower = canonName.toLowerCase();
        const unverifiedPrefix = `${nameLower}::unverified`;
        const compatiblePlaceholders =
          !existing && parsedGeminiAppDate
            ? Array.from(mergedInputs.entries()).filter(
                ([k, v]) =>
                  (k === unverifiedPrefix || k.startsWith(`${unverifiedPrefix}:`)) &&
                  (!v.dosage || !cleanDosage || v.dosage.trim().toLowerCase() === cleanDosage.toLowerCase())
              )
            : [];
        const placeholderEntry = compatiblePlaceholders.length === 1 ? compatiblePlaceholders[0] : undefined;

        const skipRedundantUndatedEcho =
          !parsedGeminiAppDate &&
          inputDocIsDigital &&
          Array.from(mergedInputs.values()).some(
            (v) =>
              canonicalizeInputSubstanceName(v.name).toLowerCase() === nameLower &&
              v.applicationDateVerified !== false &&
              (!cleanDosage || !v.dosage || v.dosage.trim().toLowerCase() === cleanDosage.toLowerCase())
          );
        if (skipRedundantUndatedEcho) continue;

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
        } else if (!existing) {
          mergedInputs.set(key, {
            name: canonName,
            applicationDate: parsedGeminiAppDate ?? harvestDate,
            applicationDateVerified: Boolean(parsedGeminiAppDate),
            dosage: cleanDosage,
            withdrawalDays: gWdVal,
            withdrawalDaysVerified: hasGeminiWd,
            sourceFile:
              typeof gInp.sourceFile === "string" ? gInp.sourceFile : "03_Farm_Input_Medicine_Log.pdf",
            pageCitation: typeof gInp.pageCitation === "string" ? gInp.pageCitation : "Input Log · Extracted",
          });
        } else {
          const shouldUpgradeDate = !existing.applicationDateVerified && Boolean(parsedGeminiAppDate);
          const mergedWd = mergeVerifiedWd(
            existing.withdrawalDays,
            existing.withdrawalDaysVerified,
            gWdVal,
            hasGeminiWd
          );
          if (
            shouldUpgradeDate ||
            mergedWd.withdrawalDays !== existing.withdrawalDays ||
            mergedWd.withdrawalDaysVerified !== existing.withdrawalDaysVerified
          ) {
            mergedInputs.set(key, {
              ...existing,
              applicationDate:
                shouldUpgradeDate && parsedGeminiAppDate ? parsedGeminiAppDate : existing.applicationDate,
              applicationDateVerified: existing.applicationDateVerified || Boolean(parsedGeminiAppDate),
              ...mergedWd,
            });
          }
        }
      }
    }
  }

  return Array.from(mergedInputs.values());
}

function normalizeGeminiFarmId(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const up = raw.trim().toUpperCase();
  if (!up || up === "UNSPECIFIED" || up === "UNSPECIFIED-FARM-ID" || up === "NULL") return undefined;
  return up;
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

  const mergedClaimIndices = new Set<number>();
  for (const gc of gemini.documentClaims) {
    if (!gc || typeof gc.docType !== "string" || !uploadedDocTypes.has(gc.docType as MandatoryDocKey))
      continue;
    const docIdRaw = typeof gc.docId === "string" ? gc.docId.trim().toLowerCase() : "";
    const rawName = typeof gc.fileName === "string" ? gc.fileName.trim() : "";
    let targetIdx = -1;
    const docIdMatch = docIdRaw.match(/^doc-(\d+)$/);
    if (docIdMatch) {
      const idx = Number(docIdMatch[1]) - 1;
      if (idx >= 0 && idx < claimsList.length && claimsList.at(idx)?.docType === gc.docType) targetIdx = idx;
    }
    if (targetIdx < 0 && rawName) {
      const lowerName = rawName.toLowerCase();
      const sameNameMatches = claimsList
        .map((c, idx) => ({ c, idx }))
        .filter((x) => x.c.docType === gc.docType && x.c.fileName.trim().toLowerCase() === lowerName);
      if (sameNameMatches.length === 1 && sameNameMatches[0]) {
        targetIdx = sameNameMatches[0].idx;
      } else if (sameNameMatches.length > 1) {
        const nextUnmerged = sameNameMatches.find((x) => !mergedClaimIndices.has(x.idx));
        if (nextUnmerged) targetIdx = nextUnmerged.idx;
      }
    }
    if (targetIdx < 0) {
      const sameTypeMatches = claimsList
        .map((c, idx) => ({ c, idx }))
        .filter((x) => x.c.docType === gc.docType);
      if (sameTypeMatches.length === 1 && sameTypeMatches[0]) targetIdx = sameTypeMatches[0].idx;
    }
    const existing = targetIdx >= 0 ? claimsList.at(targetIdx) : undefined;
    if (!existing) continue;

    mergedClaimIndices.add(targetIdx);
    const gFarm = normalizeGeminiFarmId(gc.farmId);
    const gPond =
      typeof gc.pondNumber === "string" && gc.pondNumber.trim().length > 0
        ? gc.pondNumber.trim().toUpperCase()
        : undefined;
    const gLot =
      typeof gc.lotId === "string" && gc.lotId.trim().length > 0 ? gc.lotId.trim().toUpperCase() : undefined;
    const gSpecies =
      typeof gc.species === "string" && gc.species.trim().length > 0 ? gc.species.trim() : undefined;

    const useDetFarm = existing.farmIdFromText === true && Boolean(existing.farmId?.trim());
    const useDetPond = existing.pondFromText === true && Boolean(existing.pondNumber?.trim());
    const useDetLot = existing.lotFromText === true && Boolean(existing.lotId?.trim());
    const useDetSpecies = existing.speciesFromText === true && Boolean(existing.species?.trim());

    claimsList = claimsList.map((c, cIdx) =>
      cIdx === targetIdx
        ? {
            docType: existing.docType,
            fileName: existing.fileName || rawName || `${gc.docType}.pdf`,
            farmId: useDetFarm ? existing.farmId : gFarm || existing.farmId,
            farmIdFromText: useDetFarm ? true : Boolean(gFarm),
            pondNumber: useDetPond ? existing.pondNumber : gPond || existing.pondNumber,
            pondFromText: useDetPond ? true : Boolean(gPond),
            lotId: useDetLot ? existing.lotId : gLot || existing.lotId,
            lotFromText: useDetLot ? true : Boolean(gLot),
            species: useDetSpecies ? existing.species : gSpecies || existing.species,
            speciesFromText: useDetSpecies ? true : Boolean(gSpecies),
            documentDate: existing.documentDate || normalizeDateToIso(gc.documentDate ?? undefined),
          }
        : c
    );
  }
  return claimsList;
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
  const extras: Array<[CanonicalAnalyteKey, string]> = [
    ["enrofloxacin", "Enrofloxacin"],
    ["ciprofloxacin", "Ciprofloxacin"],
    ["sulfonamides", "Sulfonamides"],
  ];
  for (const [key, label] of extras) {
    const val =
      key === "enrofloxacin"
        ? mergedAnalytesMap.enrofloxacin
        : key === "ciprofloxacin"
          ? mergedAnalytesMap.ciprofloxacin
          : mergedAnalytesMap.sulfonamides;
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
