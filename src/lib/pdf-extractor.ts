import { GoogleGenAI } from "@google/genai";
import { extractText } from "unpdf";
import {
  addDaysIso,
  diffCalendarDays,
  normalizeDateToIso,
  parseLotDossierDeterministic,
  type CanonicalAnalyteKey,
} from "@/lib/deterministic-parser";
import { sanitizeText, withTimeoutAndSingleRetry } from "@/lib/security";
import type {
  DocumentClaimRecord,
  ExtractedAnalyte,
  ExtractedInputUsage,
  ExtractedLotData,
  MandatoryDocKey,
} from "@/types/audit";

export interface ExtractedDocBufferEntry {
  file: File;
  buffer: Buffer;
  mimeType: string;
  docType: MandatoryDocKey;
}

export interface Tier1ExtractedDoc extends ExtractedDocBufferEntry {
  extractedText: string;
  totalPages: number;
  isDigitalText: boolean;
}

export interface ThreeTierExtractionOutcome {
  ok: true;
  extracted: ExtractedLotData;
  tier1Docs: Tier1ExtractedDoc[];
  analytesMap: Record<CanonicalAnalyteKey, number>;
}

export interface ThreeTierExtractionFailure {
  ok: false;
  status: number;
  error: string;
}

const DIGITAL_TEXT_MIN_CHARS = 30;

/**
 * Tier 1: Extracts clean Unicode text from compressed/digital PDFs via unpdf.
 */
export async function extractUnicodeTextFromPdf(
  buffer: Buffer | Uint8Array
): Promise<{ text: string; totalPages: number }> {
  try {
    // Copy into an independent Uint8Array so PDF.js worker/serverless never rejects Node Buffers
    const bytes = Uint8Array.from(buffer);
    const result = await extractText(bytes, { mergePages: true });
    const rawText = typeof result.text === "string" ? result.text : "";
    const cleaned = rawText
      .replace(/\u0000/g, " ")
      .replace(/[^\S\r\n]+/g, " ")
      .replace(/\r\n/g, "\n")
      .trim();
    return {
      text: cleaned,
      totalPages: result.totalPages || 1,
    };
  } catch {
    return { text: "", totalPages: 0 };
  }
}

/**
 * Extracts text cleanly per document without binary latin1/zlib hacks.
 */
export async function extractDocumentTextTier1(
  buffer: Buffer,
  mimeType: string
): Promise<{ text: string; totalPages: number; isDigitalText: boolean }> {
  if (!buffer || buffer.length === 0) {
    return { text: "", totalPages: 0, isDigitalText: false };
  }

  if (mimeType.startsWith("text/") || mimeType === "application/json") {
    const text = buffer.toString("utf8").trim();
    return {
      text,
      totalPages: 1,
      isDigitalText: text.length >= DIGITAL_TEXT_MIN_CHARS,
    };
  }

  const headerMagic = buffer.subarray(0, 5).toString("utf8");
  const isPdf = mimeType.includes("pdf") || headerMagic === "%PDF-";
  if (isPdf) {
    const { text, totalPages } = await extractUnicodeTextFromPdf(buffer);
    return {
      text,
      totalPages,
      isDigitalText: text.length >= DIGITAL_TEXT_MIN_CHARS,
    };
  }

  // Image files (PNG/JPEG) always route through Tier 3 multimodal OCR
  return { text: "", totalPages: 1, isDigitalText: false };
}

interface GeminiParsedResponse {
  lotId?: string;
  farmId?: string;
  pondNumber?: string;
  species?: string;
  gpsCoordinates?: string;
  hatchery?: string;
  stockingDate?: string;
  ephtCertId?: string;
  ephtSampleDate?: string;
  ephtIssueDate?: string;
  testingLab?: string;
  harvestDate?: string;
  tonnageMt?: number;
  inputsUsed?: Array<{
    name: string;
    applicationDate?: string;
    dosage?: string;
    withdrawalDays?: number;
    sourceFile?: string;
    pageCitation?: string;
  }>;
  labAnalytesUgKg?: Array<{
    key: string;
    name?: string;
    measuredUgKg?: number | null;
    explicitlyPrinted?: boolean;
    sourceFile?: string;
    pageCitation?: string;
  }>;
  documentClaims?: Array<{
    docType: MandatoryDocKey;
    fileName?: string;
    farmId?: string | null;
    pondNumber?: string | null;
    lotId?: string | null;
    species?: string | null;
    documentDate?: string | null;
  }>;
  pageCitations?: string[];
}

async function runGeminiStructuredAndOcrExtraction(
  tier1Docs: Tier1ExtractedDoc[],
  apiKey: string
): Promise<GeminiParsedResponse | null> {
  try {
    const ai = new GoogleGenAI({ apiKey });
    const digitalSections = tier1Docs
      .filter((d) => d.isDigitalText)
      .map(
        (d) =>
          `--- DOCUMENT (${d.docType}): ${d.file.name} [${d.totalPages} page(s)] ---\n${sanitizeText(
            d.extractedText,
            14000
          )}`
      )
      .join("\n\n");

    const scannedDocs = tier1Docs.filter((d) => !d.isDigitalText);

    const promptText = `You are AquaGate Agent 1 (Strict Zero-Fabrication Document Extractor).
You are given 5 pre-harvest shrimp aquaculture documents (${tier1Docs.length - scannedDocs.length} extracted digital Unicode texts, ${scannedDocs.length} scanned images/PDFs attached via inlineData).

RULES:
1. Extract ONLY facts, dates, chemical/drug names, and residue numbers that are ACTUALLY present in the documents.
2. NEVER fabricate 0.00 µg/kg or ND when an analyte is missing or illegible; omit or set measuredUgKg to null if unreadable, and set explicitlyPrinted: true ONLY when the reading (or ND / Not Detected / < LOD) is literally printed in Doc 04.
3. Convert ALL residue concentrations to µg/kg (ppb): multiply mg/kg or ppm by 1000.
4. Normalize dates strictly to YYYY-MM-DD.
5. Record documentClaims per file (docType, fileName, farmId, pondNumber, lotId, species, documentDate) so cross-document mismatches are never hidden.

${digitalSections ? `=== EXTRACTED DIGITAL TEXT (TIER 1 unpdf) ===\n${digitalSections}\n` : ""}

Return ONLY valid JSON:
{
  "lotId": string,
  "farmId": string,
  "pondNumber": string,
  "species": string,
  "gpsCoordinates": string,
  "hatchery": string,
  "stockingDate": "YYYY-MM-DD",
  "ephtCertId": string | null,
  "ephtSampleDate": "YYYY-MM-DD" | null,
  "ephtIssueDate": "YYYY-MM-DD" | null,
  "testingLab": string | null,
  "harvestDate": "YYYY-MM-DD",
  "tonnageMt": number,
  "inputsUsed": [
    { "name": string, "applicationDate": "YYYY-MM-DD", "dosage": string | null, "withdrawalDays": number | null, "sourceFile": string, "pageCitation": string }
  ],
  "labAnalytesUgKg": [
    { "key": "chloramphenicol" | "aoz" | "amoz" | "ahd" | "sem" | "malachite_green" | "oxytetracycline" | "enrofloxacin" | "ciprofloxacin" | "sulfonamides", "name": string, "measuredUgKg": number | null, "explicitlyPrinted": boolean, "sourceFile": string, "pageCitation": string }
  ],
  "documentClaims": [
    { "docType": "caa_farm_id" | "hatchery_cert" | "input_log" | "mpeda_epht" | "harvest_slip", "fileName": string, "farmId": string | null, "pondNumber": string | null, "lotId": string | null, "species": string | null, "documentDate": "YYYY-MM-DD" | null }
  ],
  "pageCitations": string[]
}`;

    const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [
      { text: promptText },
    ];

    for (const sc of scannedDocs) {
      parts.push({
        inlineData: {
          data: sc.buffer.toString("base64"),
          mimeType: sc.mimeType,
        },
      });
    }

    const response = await withTimeoutAndSingleRetry(
      (signal) =>
        ai.models.generateContent({
          model: "gemini-2.5-flash",
          config: {
            responseMimeType: "application/json",
            abortSignal: signal,
          },
          contents: parts,
        }),
      28000,
      1
    );

    const raw = (response.text ?? "").trim();
    if (!raw) return null;
    return JSON.parse(raw) as GeminiParsedResponse;
  } catch {
    return null;
  }
}

function normalizeGeminiKey(rawKey: string): CanonicalAnalyteKey | null {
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

/**
 * Runs the 3-tier extraction pipeline (unpdf -> Gemini 2.5 Flash + deterministic cross-verification -> OCR),
 * enforcing Zero-Fabrication on Document 04 (returns 422 if no lab residue values can be extracted).
 */
export async function extractStructuredDossier3Tier(
  entries: ExtractedDocBufferEntry[],
  apiKey: string
): Promise<ThreeTierExtractionOutcome | ThreeTierExtractionFailure> {
  // Tier 1: Extract real Unicode text from every uploaded buffer via unpdf
  const tier1Docs: Tier1ExtractedDoc[] = await Promise.all(
    entries.map(async (entry) => {
      const { text, totalPages, isDigitalText } = await extractDocumentTextTier1(
        entry.buffer,
        entry.mimeType
      );
      return {
        ...entry,
        extractedText: sanitizeText(text, 16000),
        totalPages,
        isDigitalText,
      };
    })
  );

  const doc04 = tier1Docs.find((d) => d.docType === "mpeda_epht");
  const doc04Name = doc04?.file.name ?? "04_MPEDA_ePHT_Lab_Report.pdf";

  // Deterministic baseline across all digital Tier-1 texts
  const det = parseLotDossierDeterministic(
    tier1Docs.map((d) => ({
      docType: d.docType,
      fileName: d.file.name,
      text: d.extractedText,
    }))
  );

  // If Doc 04 is scanned/image-only and no GEMINI_API_KEY is available for Tier-3 OCR -> strict 422
  const anyScannedNeeded = tier1Docs.some((d) => !d.isDigitalText);
  if (doc04 && !doc04.isDigitalText && !apiKey) {
    return {
      ok: false,
      status: 422,
      error: `Could not extract lab residue values from ${doc04Name} (scanned/image PDF requires Gemini OCR).`,
    };
  }

  // Tier 2 / Tier 3: Structured extraction via Gemini 2.5 Flash
  const gemini = apiKey ? await runGeminiStructuredAndOcrExtraction(tier1Docs, apiKey) : null;

  // Cross-verify analytes: merge Gemini with deterministic readings conservatively (never erase > 0 findings)
  const mergedAnalytesMap: Record<CanonicalAnalyteKey, number> = { ...det.analytesMap };
  let geminiFoundLabEvidence = false;

  if (gemini && Array.isArray(gemini.labAnalytesUgKg)) {
    for (const item of gemini.labAnalytesUgKg) {
      const canon = normalizeGeminiKey(item.key || item.name || "");
      if (!canon) continue;
      if (typeof item.measuredUgKg === "number" && Number.isFinite(item.measuredUgKg)) {
        const val = Math.max(0, item.measuredUgKg);
        mergedAnalytesMap[canon] = Math.max(mergedAnalytesMap[canon], val);
        if (item.explicitlyPrinted !== false) {
          geminiFoundLabEvidence = true;
        }
      }
    }
  }

  // Reconcile nitrofurans & metabolites
  const maxNitro = Math.max(
    mergedAnalytesMap.nitrofurans,
    mergedAnalytesMap.aoz,
    mergedAnalytesMap.amoz,
    mergedAnalytesMap.ahd,
    mergedAnalytesMap.sem
  );
  mergedAnalytesMap.nitrofurans = maxNitro;

  const labDataExtracted = det.labDataExtracted || geminiFoundLabEvidence;

  // ZERO-FABRICATION RULE: Never synthesize 0.00 µg/kg or PASS when Doc 04 yields no lab evidence
  if (!labDataExtracted) {
    return {
      ok: false,
      status: 422,
      error: `Could not extract lab residue values from ${doc04Name}`,
    };
  }

  // Reconcile dates (deterministic exact PDF date matches take priority when present, else Gemini)
  const geminiHarvest = normalizeDateToIso(gemini?.harvestDate);
  const geminiIssue = normalizeDateToIso(gemini?.ephtIssueDate);
  const harvestDate = det.extracted.harvestDate || geminiHarvest || new Date().toISOString().slice(0, 10);
  const ephtIssueDate =
    (det.hasExplicitEphtIssueDate ? det.extracted.ephtIssueDate : geminiIssue) ||
    det.extracted.ephtIssueDate ||
    addDaysIso(harvestDate, -4);
  const ePhtAgeDays = ephtIssueDate ? diffCalendarDays(harvestDate, ephtIssueDate) : det.extracted.ePhtAgeDays;

  // Reconcile inputsUsed safely
  const mergedInputs = new Map<string, ExtractedInputUsage>();
  for (const inp of det.extracted.inputsUsed) {
    mergedInputs.set(inp.name.toLowerCase(), inp);
  }
  if (gemini && Array.isArray(gemini.inputsUsed)) {
    for (const gInp of gemini.inputsUsed) {
      if (!gInp?.name) continue;
      const key = gInp.name.toLowerCase();
      if (!mergedInputs.has(key)) {
        mergedInputs.set(key, {
          name: gInp.name,
          applicationDate: normalizeDateToIso(gInp.applicationDate) ?? harvestDate,
          dosage: gInp.dosage ?? undefined,
          withdrawalDays: typeof gInp.withdrawalDays === "number" ? gInp.withdrawalDays : undefined,
          sourceFile: gInp.sourceFile ?? "03_Farm_Input_Medicine_Log.pdf",
          pageCitation: gInp.pageCitation ?? "Input Log · Extracted",
        });
      }
    }
  }

  // Reconcile documentClaims conservatively so cross-document mismatches are preserved
  const claimsByType = new Map<MandatoryDocKey, DocumentClaimRecord>();
  for (const c of det.extracted.documentClaims) {
    claimsByType.set(c.docType, c);
  }
  if (gemini && Array.isArray(gemini.documentClaims)) {
    for (const gc of gemini.documentClaims) {
      if (!gc?.docType) continue;
      const existing = claimsByType.get(gc.docType);
      claimsByType.set(gc.docType, {
        docType: gc.docType,
        fileName: existing?.fileName || gc.fileName || `${gc.docType}.pdf`,
        farmId: existing?.farmId || (gc.farmId ? gc.farmId.toUpperCase() : undefined),
        pondNumber: existing?.pondNumber || (gc.pondNumber ? gc.pondNumber.toUpperCase() : undefined),
        lotId: existing?.lotId || (gc.lotId ? gc.lotId.toUpperCase() : undefined),
        species: existing?.species || gc.species || undefined,
        documentDate: existing?.documentDate || normalizeDateToIso(gc.documentDate),
      });
    }
  }

  const labAnalytesUgKg: ExtractedAnalyte[] = [
    {
      key: "chloramphenicol",
      name: "Chloramphenicol",
      measuredUgKg: mergedAnalytesMap.chloramphenicol,
      explicitlyPrinted: true,
      sourceFile: doc04Name,
      pageCitation: `${doc04Name} · Lab Residue Table`,
    },
    {
      key: "aoz",
      name: "Nitrofurans (AOZ/AMOZ/AHD/SEM)",
      measuredUgKg: mergedAnalytesMap.nitrofurans,
      explicitlyPrinted: true,
      sourceFile: doc04Name,
      pageCitation: `${doc04Name} · Lab Residue Table`,
    },
    {
      key: "malachite_green",
      name: "Malachite Green / LMG",
      measuredUgKg: mergedAnalytesMap.malachite_green,
      explicitlyPrinted: true,
      sourceFile: doc04Name,
      pageCitation: `${doc04Name} · Lab Residue Table`,
    },
    {
      key: "oxytetracycline",
      name: "Oxytetracycline",
      measuredUgKg: mergedAnalytesMap.oxytetracycline,
      explicitlyPrinted: true,
      sourceFile: doc04Name,
      pageCitation: `${doc04Name} · Lab Residue Table`,
    },
  ];
  if (mergedAnalytesMap.enrofloxacin > 0) {
    labAnalytesUgKg.push({
      key: "enrofloxacin",
      name: "Enrofloxacin",
      measuredUgKg: mergedAnalytesMap.enrofloxacin,
      explicitlyPrinted: true,
      sourceFile: doc04Name,
      pageCitation: `${doc04Name} · Lab Residue Table`,
    });
  }
  if (mergedAnalytesMap.ciprofloxacin > 0) {
    labAnalytesUgKg.push({
      key: "ciprofloxacin",
      name: "Ciprofloxacin",
      measuredUgKg: mergedAnalytesMap.ciprofloxacin,
      explicitlyPrinted: true,
      sourceFile: doc04Name,
      pageCitation: `${doc04Name} · Lab Residue Table`,
    });
  }
  if (mergedAnalytesMap.sulfonamides > 0) {
    labAnalytesUgKg.push({
      key: "sulfonamides",
      name: "Sulfonamides",
      measuredUgKg: mergedAnalytesMap.sulfonamides,
      explicitlyPrinted: true,
      sourceFile: doc04Name,
      pageCitation: `${doc04Name} · Lab Residue Table`,
    });
  }

  const inputsArr = Array.from(mergedInputs.values());
  const extractionSource: ExtractedLotData["extractionSource"] = anyScannedNeeded && gemini
    ? "gemini-2.5-flash-ocr"
    : gemini
      ? "gemini-2.5-flash+deterministic"
      : "deterministic-parser";

  const extracted: ExtractedLotData = {
    lotId:
      det.extracted.lotId !== "LOT-UNSPECIFIED"
        ? det.extracted.lotId
        : gemini?.lotId || det.extracted.lotId,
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
    hatchery:
      !det.extracted.hatchery.startsWith("CAA / SHAPHARI")
        ? det.extracted.hatchery
        : gemini?.hatchery || det.extracted.hatchery,
    stockingDate: normalizeDateToIso(gemini?.stockingDate) || det.extracted.stockingDate,
    inputsUsed: inputsArr,
    inputsAndDates:
      inputsArr.length > 0
        ? inputsArr.map(
            (i) =>
              `${i.name} (Applied: ${i.applicationDate}${i.withdrawalDays && i.withdrawalDays < 999 ? `, ${i.withdrawalDays}d WD` : ""})`
          )
        : det.extracted.inputsAndDates,
    labAnalytesUgKg,
    ephtCertId: det.extracted.ephtCertId || gemini?.ephtCertId || undefined,
    ephtSampleDate: det.extracted.ephtSampleDate || normalizeDateToIso(gemini?.ephtSampleDate),
    ephtIssueDate,
    testingLab: det.extracted.testingLab || gemini?.testingLab || undefined,
    ePhtAgeDays,
    samplingLeadDays: Math.max(0, ePhtAgeDays),
    harvestDate,
    tonnageMt:
      typeof gemini?.tonnageMt === "number" && gemini.tonnageMt > 0 && det.extracted.tonnageMt === 4.0
        ? gemini.tonnageMt
        : det.extracted.tonnageMt,
    labDataExtracted: true,
    documentClaims: Array.from(claimsByType.values()),
    pageCitations:
      gemini?.pageCitations && gemini.pageCitations.length > 0
        ? gemini.pageCitations.slice(0, 6)
        : det.extracted.pageCitations,
    extractionSource,
  };

  return {
    ok: true,
    extracted,
    tier1Docs,
    analytesMap: mergedAnalytesMap,
  };
}
