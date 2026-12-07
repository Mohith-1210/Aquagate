/** @module extraction — 3-tier pre-harvest PDF/OCR extraction, slot classification & zero-fabrication trace verification. */
import {
  diffCalendarDays,
  normalizeDateToIso,
  normalizeExtractedText,
  parseLotDossierDeterministic,
} from "@/lib/extraction/deterministic-parser";
/** @module extraction — 3-tier pre-harvest PDF/OCR extraction, slot classification & zero-fabrication trace verification. */
import {
  hasDigitalFieldDateTrace,
  ISSUE_DATE_LABEL_RX,
  PLANNED_HARVEST_DATE_LABEL_RX,
  SAMPLE_DATE_LABEL_RX,
} from "@/lib/extraction/doc04-trace-verifier";
/** @module extraction — 3-tier pre-harvest PDF/OCR extraction, slot classification & zero-fabrication trace verification. */
import {
  runGeminiIsolatedDoc04Ocr,
  runGeminiStructuredAndOcrExtraction,
} from "@/lib/extraction/gemini-ocr-client";
/** @module extraction — 3-tier pre-harvest PDF/OCR extraction, slot classification & zero-fabrication trace verification. */
import {
  buildFinalLabAnalytes,
  hydrateInputsAndClaimsFromServer,
  reconcileDocumentClaims,
  reconcileInputUsages,
  reconcileLabAnalytesFromGemini,
} from "@/lib/extraction/pdf-dossier-reconciler";
/** @module extraction — 3-tier pre-harvest PDF/OCR extraction, slot classification & zero-fabrication trace verification. */
import {
  extractDocumentTextTier1,
  type ExtractedDocBufferEntry,
  type ThreeTierExtractionFailure,
  type ThreeTierExtractionOutcome,
  type Tier1ExtractedDoc,
} from "@/lib/extraction/pdf-text-tier1";
/** @module extraction — 3-tier pre-harvest PDF/OCR extraction, slot classification & zero-fabrication trace verification. */
import { sanitizePreservingLines } from "@/lib/security/security";
import type { ExtractedLotData } from "@/types/audit";

export { extractDocumentTextTier1, type ExtractedDocBufferEntry };

/**
 * Runs the 3-tier extraction pipeline (`unpdf` -> Gemini 2.5 Flash + deterministic cross-verification -> isolated OCR),
 * enforcing Zero-Fabrication on Document 04 (returns HTTP 422 if no lab residue values can be verified).
 */
export async function extractStructuredDossier3Tier(
  entries: ExtractedDocBufferEntry[],
  apiKey: string
): Promise<ThreeTierExtractionOutcome | ThreeTierExtractionFailure> {
  const ephtEntries = entries.filter((d) => d.docType === "mpeda_epht");
  if (ephtEntries.length > 1) {
    return {
      ok: false,
      status: 422,
      error: `Multiple Doc 04 (MPEDA e-PHT Lab Report) files submitted (${ephtEntries.map((d) => d.file.name).join(" and ")}). Upload a single authoritative e-PHT report per lot.`,
    };
  }

  const tier1Docs: Tier1ExtractedDoc[] = await Promise.all(
    entries.map(async (entry) => {
      const { text, totalPages, isDigitalText } = await extractDocumentTextTier1(
        entry.buffer,
        entry.mimeType
      );
      return {
        ...entry,
        extractedText: sanitizePreservingLines(text, 16000),
        totalPages,
        isDigitalText,
      };
    })
  );

  const doc04 = tier1Docs.find((d) => d.docType === "mpeda_epht");
  const doc04Name = doc04?.file.name ?? "04_MPEDA_ePHT_Lab_Report.pdf";

  const det = parseLotDossierDeterministic(
    tier1Docs.map((d) => ({
      docType: d.docType,
      fileName: d.file.name,
      text: d.extractedText,
    }))
  );

  const anyScannedNeeded = tier1Docs.some((d) => !d.isDigitalText);
  if (doc04 && !doc04.isDigitalText && !apiKey) {
    return {
      ok: false,
      status: 422,
      error: `Could not extract lab residue values from ${doc04Name} (scanned/image PDF requires Gemini OCR).`,
    };
  }

  const doc04IsScanned = Boolean(doc04 && !doc04.isDigitalText);
  const nonDoc04ScannedDocsExist = tier1Docs.some((d) => d.docType !== "mpeda_epht" && !d.isDigitalText);
  const doc04Idx = tier1Docs.findIndex((d) => d.docType === "mpeda_epht");
  const doc04Id = doc04Idx >= 0 ? `doc-${doc04Idx + 1}` : "doc-4";

  const [gemini, geminiDoc04Isolated] = apiKey
    ? await Promise.all([
        !doc04IsScanned || nonDoc04ScannedDocsExist || tier1Docs.some((d) => d.docType !== "mpeda_epht")
          ? runGeminiStructuredAndOcrExtraction(tier1Docs, apiKey)
          : Promise.resolve(null),
        doc04IsScanned && doc04 ? runGeminiIsolatedDoc04Ocr(doc04, doc04Id, apiKey) : Promise.resolve(null),
      ])
    : [null, null];

  hydrateInputsAndClaimsFromServer(gemini, tier1Docs);
  hydrateInputsAndClaimsFromServer(geminiDoc04Isolated, tier1Docs);

  const nonDoc04Names = new Set(
    tier1Docs.filter((d) => d.docType !== "mpeda_epht").map((d) => d.file.name.trim().toLowerCase())
  );
  const doc04Flat = doc04 ? normalizeExtractedText(doc04.extractedText).flatText : "";
  const detGlobalNdSummary =
    /\b(?:all\s+75\s+caa|all\s+prohibited|antibiotic\s+residues?|banned\s+(?:antibiotics|substances)|chloramphenicol[\s/&]+nitrofurans?)[^.\n]{0,80}\b(?:not\s+detected|nd|absent|nil|negative)\b/i.test(
      doc04Flat
    );

  const { mergedAnalytesMap, geminiExplicitKeys, geminiFoundLabEvidence } = reconcileLabAnalytesFromGemini({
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

  if (!(det.labDataExtracted || geminiFoundLabEvidence)) {
    return { ok: false, status: 422, error: `Could not extract lab residue values from ${doc04Name}` };
  }

  const harvestDoc = tier1Docs.find((d) => d.docType === "harvest_slip");
  const harvestFlat = harvestDoc ? normalizeExtractedText(harvestDoc.extractedText).flatText : "";
  const detHarvest = det.hasExplicitHarvestDate ? det.extracted.harvestDate : "";
  const rawGeminiHarvest = normalizeDateToIso(gemini?.harvestDate ?? undefined);
  const geminiHarvest =
    rawGeminiHarvest &&
    gemini?.harvestDateKind === "planned" &&
    (!harvestDoc ||
      !harvestDoc.isDigitalText ||
      hasDigitalFieldDateTrace(harvestFlat, PLANNED_HARVEST_DATE_LABEL_RX, rawGeminiHarvest))
      ? rawGeminiHarvest
      : "";
  const resolvedHarvestDate = detHarvest || geminiHarvest || "";
  const harvestDateVerified = Boolean(resolvedHarvestDate);
  const harvestDate = resolvedHarvestDate || det.extracted.harvestDate;

  const detIssue = det.hasExplicitIssueDate ? det.extracted.ephtIssueDate : "";
  const rawGeminiIssue = normalizeDateToIso(
    (doc04IsScanned ? geminiDoc04Isolated?.ephtIssueDate : gemini?.ephtIssueDate) ?? undefined
  );
  const geminiIssue =
    rawGeminiIssue &&
    (doc04IsScanned ||
      !doc04?.isDigitalText ||
      hasDigitalFieldDateTrace(doc04Flat, ISSUE_DATE_LABEL_RX, rawGeminiIssue))
      ? rawGeminiIssue
      : "";
  const ephtIssueDate = detIssue || geminiIssue || "";
  const ephtIssueDateVerified = Boolean(harvestDateVerified && Boolean(ephtIssueDate));
  const ePhtAgeDays =
    harvestDateVerified && ephtIssueDate ? diffCalendarDays(resolvedHarvestDate, ephtIssueDate) : -1;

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

  const doc04MetaSource = doc04IsScanned && geminiDoc04Isolated ? geminiDoc04Isolated : gemini;
  const hasAnyGemini = Boolean(gemini || geminiDoc04Isolated);
  const extractionSource: ExtractedLotData["extractionSource"] =
    anyScannedNeeded && hasAnyGemini
      ? "gemini-2.5-flash-ocr"
      : hasAnyGemini
        ? "gemini-2.5-flash+deterministic"
        : "deterministic-parser";

  const extracted: ExtractedLotData = {
    lotId:
      det.extracted.lotId !== "LOT-UNSPECIFIED" ? det.extracted.lotId : gemini?.lotId || det.extracted.lotId,
    farmId:
      det.extracted.farmId !== "UNSPECIFIED-FARM-ID"
        ? det.extracted.farmId
        : gemini?.farmId || det.extracted.farmId,
    pondNumber:
      det.extracted.pondNumber !== "Pond P-01" || !gemini?.pondNumber
        ? det.extracted.pondNumber
        : gemini.pondNumber,
    species: gemini?.species || det.extracted.species,
    gpsCoordinates:
      det.extracted.gpsCoordinates !== "Verified on CAA Certificate"
        ? det.extracted.gpsCoordinates
        : gemini?.gpsCoordinates || det.extracted.gpsCoordinates,
    hatchery: !det.extracted.hatchery.startsWith("CAA / SHAPHARI")
      ? det.extracted.hatchery
      : gemini?.hatchery || det.extracted.hatchery,
    stockingDate: normalizeDateToIso(gemini?.stockingDate ?? undefined) || det.extracted.stockingDate,
    inputsUsed: inputsArr,
    inputsAndDates:
      inputsArr.length > 0
        ? inputsArr.map(
            (i) =>
              `${i.name} (${i.applicationDateVerified === false ? "Date unverified" : `Applied: ${i.applicationDate}`}${i.withdrawalDays && i.withdrawalDays < 999 ? `, ${i.withdrawalDays}d${i.withdrawalDaysVerified === false ? " est." : ""} WD` : ""})`
          )
        : det.extracted.inputsAndDates,
    labAnalytesUgKg,
    ephtCertId: det.extracted.ephtCertId || doc04MetaSource?.ephtCertId || gemini?.ephtCertId || undefined,
    ephtSampleDate:
      det.extracted.ephtSampleDate ||
      (() => {
        const cand = normalizeDateToIso(
          (doc04IsScanned ? geminiDoc04Isolated?.ephtSampleDate : gemini?.ephtSampleDate) ?? undefined
        );
        if (!cand) return undefined;
        if (doc04IsScanned || !doc04?.isDigitalText) return cand;
        return hasDigitalFieldDateTrace(doc04Flat, SAMPLE_DATE_LABEL_RX, cand) ? cand : undefined;
      })(),
    ephtIssueDate,
    ephtIssueDateVerified,
    testingLab: det.extracted.testingLab || doc04MetaSource?.testingLab || gemini?.testingLab || undefined,
    ePhtAgeDays,
    samplingLeadDays: Math.max(0, ePhtAgeDays),
    harvestDate,
    harvestDateVerified,
    tonnageMt: det.extracted.tonnageVerified
      ? det.extracted.tonnageMt
      : gemini?.tonnageVerifiedFromHarvestWeight === true &&
          typeof gemini?.tonnageMt === "number" &&
          Number.isFinite(gemini.tonnageMt) &&
          gemini.tonnageMt > 0
        ? gemini.tonnageMt
        : det.extracted.tonnageMt,
    tonnageVerified: Boolean(
      det.extracted.tonnageVerified ||
      (gemini?.tonnageVerifiedFromHarvestWeight === true &&
        typeof gemini?.tonnageMt === "number" &&
        Number.isFinite(gemini.tonnageMt) &&
        gemini.tonnageMt > 0)
    ),
    labDataExtracted: true,
    documentClaims: claimsList,
    pageCitations:
      gemini?.pageCitations && gemini.pageCitations.length > 0
        ? gemini.pageCitations.slice(0, 6)
        : det.extracted.pageCitations,
    extractionSource,
  };

  return { ok: true, extracted, tier1Docs, analytesMap: mergedAnalytesMap };
}
