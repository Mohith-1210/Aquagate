/**
 * @module extraction/tier1-budget-sanitizer
 * Enforces Tier-1 document cardinality, page/text budgets, hidden-text warnings, and prompt-injection stripping.
 */
import type { DeterministicDossierResult } from "@/lib/extraction/deterministic-parser";
import type {
  ExtractedDocBufferEntry,
  ThreeTierExtractionFailure,
  Tier1ExtractedDoc,
} from "@/lib/extraction/pdf-text-tier1";
import { detectAndStripInstructionText } from "@/lib/extraction/text-normalizer";

/** Ensures at most one Document 04 (`mpeda_epht`) file is present in the dossier. */
export function validateSingleEphtEntry(
  entries: ExtractedDocBufferEntry[]
): ThreeTierExtractionFailure | null {
  const ephtEntries = entries.filter((d) => d.docType === "mpeda_epht");
  if (ephtEntries.length <= 1) return null;
  return {
    ok: false,
    status: 422,
    error: `Multiple Doc 04 (MPEDA e-PHT Lab Report) files submitted (${ephtEntries.map((d) => d.file.name).join(" and ")}). Upload a single authoritative e-PHT report per lot.`,
  };
}

/** Rejects documents that exceeded the Tier-1 page/byte/time budgets or failed PDF parsing. */
export function validateTier1DocBudgets(tier1Docs: Tier1ExtractedDoc[]): ThreeTierExtractionFailure | null {
  for (const doc of tier1Docs) {
    if (doc.exceededBudgetReason) {
      return { ok: false, status: 422, error: `${doc.file.name}: ${doc.exceededBudgetReason}` };
    }
    if (doc.parseFailed) {
      return {
        ok: false,
        status: 422,
        error: `PDF "${doc.file.name}" is corrupted or unparseable.`,
      };
    }
  }
  return null;
}

/** Collects hidden-text and prompt-injection warnings and strips injection directives before Gemini submission. */
export function collectSecurityWarningsAndSanitizeDocs(tier1Docs: Tier1ExtractedDoc[]): {
  geminiReadyDocs: Tier1ExtractedDoc[];
  securityWarnings: string[];
} {
  const securityWarnings: string[] = [];
  const geminiReadyDocs = tier1Docs.map((doc, idx) => {
    const docNum = idx + 1;
    if (doc.hiddenTextIgnoredCount && doc.hiddenTextIgnoredCount > 0) {
      securityWarnings.push(`${doc.hiddenTextIgnoredCount} hidden text item(s) ignored in Doc ${docNum}`);
    }
    const { sanitizedText, detectedPhrases } = detectAndStripInstructionText(doc.extractedText);
    if (detectedPhrases.length > 0) {
      securityWarnings.push(`Instruction-like text found in Doc ${docNum} and ignored`);
    }
    return { ...doc, extractedText: sanitizedText };
  });
  return { geminiReadyDocs, securityWarnings };
}

/** Validates ambiguous Doc 04 readings and unconfigured OCR requirements before calling Gemini. */
export function validateDeterministicLabPreflight(params: {
  det: DeterministicDossierResult;
  doc04: Tier1ExtractedDoc | undefined;
  doc04Name: string;
  apiKey: string;
}): ThreeTierExtractionFailure | null {
  const { det, doc04, doc04Name, apiKey } = params;
  const firstAmbiguous = det.ambiguousReadings?.[0];
  if (firstAmbiguous) {
    return {
      ok: false,
      status: 422,
      error: `Residue value for ${firstAmbiguous.analyte} is ambiguous (${firstAmbiguous.raw}). Obtain a report with an explicit value or Not Detected.`,
    };
  }
  const doc04IsScanned = Boolean(doc04 && !doc04.isDigitalText);
  if (doc04IsScanned && !apiKey) {
    return {
      ok: false,
      status: 422,
      error: `Could not extract lab residue values from ${doc04Name} (scanned/image PDF requires Gemini OCR).`,
    };
  }
  return null;
}
