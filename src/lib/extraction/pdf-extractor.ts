/** @module extraction — 3-tier pre-harvest PDF/OCR extraction, slot classification & zero-fabrication trace verification. */
import {
  diffCalendarDays,
  normalizeDateToIso,
  normalizeExtractedText,
  parseLotDossierDeterministic,
  type CanonicalAnalyteKey,
  type DeterministicDossierResult,
} from "@/lib/extraction/deterministic-parser";
import {
  hasDigitalFieldDateTrace,
  ISSUE_DATE_LABEL_RX,
  PLANNED_HARVEST_DATE_LABEL_RX,
  SAMPLE_DATE_LABEL_RX,
} from "@/lib/extraction/doc04-trace-verifier";
import {
  runGeminiIsolatedDoc04Ocr,
  runGeminiStructuredAndOcrExtraction,
  type GeminiParsedResponse,
} from "@/lib/extraction/gemini-ocr-client";
import {
  buildFinalLabAnalytes,
  hydrateInputsAndClaimsFromServer,
  reconcileDocumentClaims,
  reconcileInputUsages,
  reconcileLabAnalytesFromGemini,
} from "@/lib/extraction/pdf-dossier-reconciler";
import {
  buildDossierCacheKey,
  getCachedExtractionOutcome,
  setCachedExtractionOutcome,
} from "@/lib/extraction/extraction-cache";
import {
  extractAllDocsTier1Concurrent,
  extractDocumentTextTier1,
  type ExtractedDocBufferEntry,
  type ThreeTierExtractionFailure,
  type ThreeTierExtractionOutcome,
  type Tier1ExtractedDoc,
} from "@/lib/extraction/pdf-text-tier1";
import type { ExtractedLotData } from "@/types/audit";

export { extractDocumentTextTier1, type ExtractedDocBufferEntry };

function resolveHarvestDateWithTrace(
  det: DeterministicDossierResult,
  gemini: GeminiParsedResponse | null,
  harvestDoc: Tier1ExtractedDoc | undefined
) {
  const harvestFlat = harvestDoc ? normalizeExtractedText(harvestDoc.extractedText).flatText : "";
  const detHarvest = det.hasExplicitHarvestDate ? det.extracted.harvestDate : "";
  const rawGeminiHarvest = normalizeDateToIso(gemini?.harvestDate ?? undefined);
  const needsDigitalTrace = Boolean(harvestDoc?.isDigitalText);
  const traceOk =
    !needsDigitalTrace ||
    !rawGeminiHarvest ||
    hasDigitalFieldDateTrace(harvestFlat, PLANNED_HARVEST_DATE_LABEL_RX, rawGeminiHarvest);
  const geminiHarvest =
    rawGeminiHarvest && gemini?.harvestDateKind === "planned" && traceOk ? rawGeminiHarvest : "";

  const resolvedHarvestDate = detHarvest || geminiHarvest || "";
  return {
    resolvedHarvestDate,
    harvestDateVerified: Boolean(resolvedHarvestDate),
    harvestDate: resolvedHarvestDate || det.extracted.harvestDate,
  };
}

function verifyDoc04FieldDate(
  rawDate: string | null | undefined,
  labelRx: RegExp,
  doc04: Tier1ExtractedDoc | undefined,
  doc04Flat: string,
  doc04IsScanned: boolean
): string | undefined {
  const iso = normalizeDateToIso(rawDate ?? undefined);
  if (!iso) return undefined;
  if (doc04IsScanned || !doc04?.isDigitalText) return iso;
  return hasDigitalFieldDateTrace(doc04Flat, labelRx, iso) ? iso : undefined;
}

function resolveEphtIssueAndSampleDates(params: {
  det: DeterministicDossierResult;
  gemini: GeminiParsedResponse | null;
  geminiDoc04Isolated: GeminiParsedResponse | null;
  doc04: Tier1ExtractedDoc | undefined;
  doc04Flat: string;
  doc04IsScanned: boolean;
  resolvedHarvestDate: string;
  harvestDateVerified: boolean;
}) {
  const {
    det,
    gemini,
    geminiDoc04Isolated,
    doc04,
    doc04Flat,
    doc04IsScanned,
    resolvedHarvestDate,
    harvestDateVerified,
  } = params;
  const doc04Source = doc04IsScanned ? geminiDoc04Isolated : gemini;
  const geminiIssue = verifyDoc04FieldDate(
    doc04Source?.ephtIssueDate,
    ISSUE_DATE_LABEL_RX,
    doc04,
    doc04Flat,
    doc04IsScanned
  );
  const detIssue = det.hasExplicitIssueDate ? det.extracted.ephtIssueDate : "";
  const ephtIssueDate = detIssue || geminiIssue || "";
  const ephtIssueDateVerified = harvestDateVerified && Boolean(ephtIssueDate);
  const ePhtAgeDays = ephtIssueDateVerified ? diffCalendarDays(resolvedHarvestDate, ephtIssueDate) : -1;
  const ephtSampleDate =
    det.extracted.ephtSampleDate ??
    verifyDoc04FieldDate(doc04Source?.ephtSampleDate, SAMPLE_DATE_LABEL_RX, doc04, doc04Flat, doc04IsScanned);

  return { ephtIssueDate, ephtIssueDateVerified, ePhtAgeDays, ephtSampleDate };
}

function resolveExtractionTonnage(det: DeterministicDossierResult, gemini: GeminiParsedResponse | null) {
  const geminiMass = gemini?.tonnageMt;
  const geminiMassValid =
    gemini?.tonnageVerifiedFromHarvestWeight === true &&
    typeof geminiMass === "number" &&
    Number.isFinite(geminiMass) &&
    geminiMass > 0;
  return {
    tonnageMt: det.extracted.tonnageVerified
      ? det.extracted.tonnageMt
      : geminiMassValid
        ? geminiMass
        : det.extracted.tonnageMt,
    tonnageVerified: det.extracted.tonnageVerified || geminiMassValid,
  };
}

function pickPrimaryField(detVal: string, placeholder: string, geminiVal: string | null | undefined): string {
  return detVal !== placeholder ? detVal : geminiVal || detVal;
}

function formatInputsSummary(inputsArr: ExtractedLotData["inputsUsed"], fallback: string[]): string[] {
  if (inputsArr.length === 0) return fallback;
  return inputsArr.map((i) => {
    const dPart = i.applicationDateVerified === false ? "Date unverified" : `Applied: ${i.applicationDate}`;
    const hasWd = Boolean(i.withdrawalDays && i.withdrawalDays < 999);
    const est = i.withdrawalDaysVerified === false ? " est." : "";
    const wPart = hasWd ? `, ${i.withdrawalDays}d${est} WD` : "";
    return `${i.name} (${dPart}${wPart})`;
  });
}

function resolveCoreLotFields(det: DeterministicDossierResult, gemini: GeminiParsedResponse | null) {
  const pondRaw = det.extracted.pondNumber;
  return {
    lotId: pickPrimaryField(det.extracted.lotId, "LOT-UNSPECIFIED", gemini?.lotId),
    farmId: pickPrimaryField(det.extracted.farmId, "UNSPECIFIED-FARM-ID", gemini?.farmId),
    pondNumber: pondRaw !== "Pond P-01" || !gemini?.pondNumber ? pondRaw : gemini.pondNumber,
    species: gemini?.species || det.extracted.species,
    gpsCoordinates: pickPrimaryField(
      det.extracted.gpsCoordinates,
      "Verified on CAA Certificate",
      gemini?.gpsCoordinates
    ),
    hatchery: !det.extracted.hatchery.startsWith("CAA / SHAPHARI")
      ? det.extracted.hatchery
      : gemini?.hatchery || det.extracted.hatchery,
    stockingDate: normalizeDateToIso(gemini?.stockingDate ?? undefined) || det.extracted.stockingDate,
  };
}

function pickExtractionSource(
  gemini: GeminiParsedResponse | null,
  geminiDoc04Isolated: GeminiParsedResponse | null,
  anyScannedNeeded: boolean
): ExtractedLotData["extractionSource"] {
  if (!gemini && !geminiDoc04Isolated) return "deterministic-parser";
  return anyScannedNeeded ? "gemini-2.5-flash-ocr" : "gemini-2.5-flash+deterministic";
}

function resolveLabCertificateMeta(
  det: DeterministicDossierResult,
  doc04Meta: GeminiParsedResponse | null,
  gemini: GeminiParsedResponse | null
) {
  return {
    ephtCertId: det.extracted.ephtCertId ?? doc04Meta?.ephtCertId ?? gemini?.ephtCertId ?? undefined,
    testingLab: det.extracted.testingLab ?? doc04Meta?.testingLab ?? gemini?.testingLab ?? undefined,
    pageCitations: gemini?.pageCitations?.length
      ? gemini.pageCitations.slice(0, 6)
      : det.extracted.pageCitations,
  };
}

function assembleFinalExtractedLot(params: {
  det: DeterministicDossierResult;
  gemini: GeminiParsedResponse | null;
  geminiDoc04Isolated: GeminiParsedResponse | null;
  tier1Docs: Tier1ExtractedDoc[];
  doc04: Tier1ExtractedDoc | undefined;
  doc04Name: string;
  doc04Flat: string;
  doc04IsScanned: boolean;
  mergedAnalytesMap: Record<CanonicalAnalyteKey, number>;
  geminiExplicitKeys: Set<CanonicalAnalyteKey>;
  anyScannedNeeded: boolean;
  disagreements: string[];
  fallbackNote?: string;
}): ExtractedLotData {
  const {
    det,
    gemini,
    geminiDoc04Isolated,
    tier1Docs,
    doc04,
    doc04Name,
    doc04Flat,
    doc04IsScanned,
    mergedAnalytesMap,
    geminiExplicitKeys,
    anyScannedNeeded,
    disagreements,
    fallbackNote,
  } = params;
  const harvestDoc = tier1Docs.find((d) => d.docType === "harvest_slip");
  const { resolvedHarvestDate, harvestDateVerified, harvestDate } = resolveHarvestDateWithTrace(
    det,
    gemini,
    harvestDoc
  );
  const ephtDates = resolveEphtIssueAndSampleDates({
    det,
    gemini,
    geminiDoc04Isolated,
    doc04,
    doc04Flat,
    doc04IsScanned,
    resolvedHarvestDate,
    harvestDateVerified,
  });

  const inputDoc = tier1Docs.find((d) => d.docType === "input_log");
  const inputsArr = reconcileInputUsages({
    detInputs: det.extracted.inputsUsed,
    gemini,
    harvestDate,
    harvestDateVerified,
    inputDocIsDigital: inputDoc?.isDigitalText !== false,
  });
  const claimsList = reconcileDocumentClaims(det.extracted.documentClaims, tier1Docs, gemini);
  const labAnalytesUgKg = buildFinalLabAnalytes(
    mergedAnalytesMap,
    det.extracted.labAnalytesUgKg,
    geminiExplicitKeys,
    doc04Name
  );
  const { tonnageMt, tonnageVerified } = resolveExtractionTonnage(det, gemini);
  const doc04Meta = doc04IsScanned ? geminiDoc04Isolated : gemini;

  return {
    ...resolveCoreLotFields(det, gemini),
    ...resolveLabCertificateMeta(det, doc04Meta, gemini),
    ...ephtDates,
    inputsUsed: inputsArr,
    inputsAndDates: formatInputsSummary(inputsArr, det.extracted.inputsAndDates),
    labAnalytesUgKg,
    samplingLeadDays: Math.max(0, ephtDates.ePhtAgeDays),
    harvestDate,
    harvestDateVerified,
    tonnageMt,
    tonnageVerified,
    labDataExtracted: true,
    documentClaims: claimsList,
    extractionDisagreements: disagreements.length > 0 ? disagreements : undefined,
    extractionFallbackNote: fallbackNote,
    extractionSource: pickExtractionSource(gemini, geminiDoc04Isolated, anyScannedNeeded),
  };
}

function buildFallbackNote(
  apiKey: string,
  gemini: GeminiParsedResponse | null,
  geminiDoc04Isolated: GeminiParsedResponse | null
): string | undefined {
  if (!apiKey)
    return "Gemini API key unset; digital dossier extracted deterministically via unpdf + regex parsers.";
  if (!gemini && !geminiDoc04Isolated) {
    return "Gemini OCR unavailable or returned empty; digital dossier extracted deterministically via unpdf + regex parsers.";
  }
  return undefined;
}

async function runGeminiOcrTier(
  tier1Docs: Tier1ExtractedDoc[],
  doc04: Tier1ExtractedDoc | undefined,
  doc04IsScanned: boolean,
  apiKey: string
): Promise<[GeminiParsedResponse | null, GeminiParsedResponse | null]> {
  if (!apiKey) return [null, null];
  const doc04Idx = tier1Docs.findIndex((d) => d.docType === "mpeda_epht");
  const doc04Id = doc04Idx >= 0 ? `doc-${doc04Idx + 1}` : "doc-4";
  const needGeneral = !doc04IsScanned || tier1Docs.some((d) => d.docType !== "mpeda_epht");

  const [generalRes, doc04Res] = await Promise.allSettled([
    needGeneral ? runGeminiStructuredAndOcrExtraction(tier1Docs, apiKey) : Promise.resolve(null),
    doc04IsScanned && doc04 ? runGeminiIsolatedDoc04Ocr(doc04, doc04Id, apiKey) : Promise.resolve(null),
  ]);
  const gemini = generalRes.status === "fulfilled" ? generalRes.value : null;
  const geminiDoc04Isolated = doc04Res.status === "fulfilled" ? doc04Res.value : null;
  hydrateInputsAndClaimsFromServer(gemini, tier1Docs);
  hydrateInputsAndClaimsFromServer(geminiDoc04Isolated, tier1Docs);
  return [gemini, geminiDoc04Isolated];
}

function validateSingleEphtEntry(entries: ExtractedDocBufferEntry[]): ThreeTierExtractionFailure | null {
  const ephtEntries = entries.filter((d) => d.docType === "mpeda_epht");
  if (ephtEntries.length <= 1) return null;
  return {
    ok: false,
    status: 422,
    error: `Multiple Doc 04 (MPEDA e-PHT Lab Report) files submitted (${ephtEntries.map((d) => d.file.name).join(" and ")}). Upload a single authoritative e-PHT report per lot.`,
  };
}

function buildDoc04VerificationMeta(tier1Docs: Tier1ExtractedDoc[], doc04: Tier1ExtractedDoc | undefined) {
  const doc04Idx = tier1Docs.findIndex((d) => d.docType === "mpeda_epht");
  const doc04Id = doc04Idx >= 0 ? `doc-${doc04Idx + 1}` : "doc-4";
  const nonDoc04Names = new Set(
    tier1Docs.filter((d) => d.docType !== "mpeda_epht").map((d) => d.file.name.trim().toLowerCase())
  );
  const doc04Flat = doc04 ? normalizeExtractedText(doc04.extractedText).flatText : "";
  const detGlobalNdSummary =
    /\b(?:all\s+75\s+caa|all\s+prohibited|antibiotic\s+residues?|banned\s+(?:antibiotics|substances)|chloramphenicol[\s/&]+nitrofurans?)[^.\n]{0,80}\b(?:not\s+detected|nd|absent|nil|negative)\b/i.test(
      doc04Flat
    );
  return { doc04Id, nonDoc04Names, doc04Flat, detGlobalNdSummary };
}

/**
 * Runs the 3-tier extraction pipeline (`unpdf` -> Gemini 2.5 Flash + deterministic cross-verification -> isolated OCR),
 * enforcing Zero-Fabrication on Document 04 (returns HTTP 422 if no lab residue values can be verified).
 */
export async function extractStructuredDossier3Tier(
  entries: ExtractedDocBufferEntry[],
  apiKey: string
): Promise<ThreeTierExtractionOutcome | ThreeTierExtractionFailure> {
  const ephtError = validateSingleEphtEntry(entries);
  if (ephtError) return ephtError;

  const cacheKey = buildDossierCacheKey(entries, Boolean(apiKey));
  const cachedOutcome = getCachedExtractionOutcome(cacheKey, entries);
  if (cachedOutcome) return cachedOutcome;

  const tier1Docs = await extractAllDocsTier1Concurrent(entries);
  const doc04 = tier1Docs.find((d) => d.docType === "mpeda_epht");
  const doc04Name = doc04?.file.name ?? "04_MPEDA_ePHT_Lab_Report.pdf";
  const det = parseLotDossierDeterministic(
    tier1Docs.map((d) => ({ docType: d.docType, fileName: d.file.name, text: d.extractedText }))
  );

  const doc04IsScanned = Boolean(doc04 && !doc04.isDigitalText);
  if (doc04IsScanned && !apiKey) {
    return {
      ok: false,
      status: 422,
      error: `Could not extract lab residue values from ${doc04Name} (scanned/image PDF requires Gemini OCR).`,
    };
  }

  const [gemini, geminiDoc04Isolated] = await runGeminiOcrTier(tier1Docs, doc04, doc04IsScanned, apiKey);
  const { doc04Id, nonDoc04Names, doc04Flat, detGlobalNdSummary } = buildDoc04VerificationMeta(
    tier1Docs,
    doc04
  );

  const { mergedAnalytesMap, geminiExplicitKeys, geminiFoundLabEvidence, disagreements } =
    reconcileLabAnalytesFromGemini({
      labCandidateSource: doc04IsScanned ? geminiDoc04Isolated : gemini,
      detAnalytesMap: det.analytesMap,
      doc04,
      doc04Id,
      doc04Name,
      doc04Flat,
      doc04IsScanned,
      nonDoc04Names,
      detGlobalNdSummary,
    });

  if (!det.labDataExtracted && !geminiFoundLabEvidence) {
    return { ok: false, status: 422, error: `Could not extract lab residue values from ${doc04Name}` };
  }

  const extracted = assembleFinalExtractedLot({
    det,
    gemini,
    geminiDoc04Isolated,
    tier1Docs,
    doc04,
    doc04Name,
    doc04Flat,
    doc04IsScanned,
    mergedAnalytesMap,
    geminiExplicitKeys,
    anyScannedNeeded: tier1Docs.some((d) => !d.isDigitalText),
    disagreements,
    fallbackNote: buildFallbackNote(apiKey, gemini, geminiDoc04Isolated),
  });
  const outcome: ThreeTierExtractionOutcome = {
    ok: true,
    extracted,
    tier1Docs,
    analytesMap: mergedAnalytesMap,
  };
  if (!apiKey || Boolean(gemini || geminiDoc04Isolated)) {
    setCachedExtractionOutcome(cacheKey, outcome);
  }
  return outcome;
}
