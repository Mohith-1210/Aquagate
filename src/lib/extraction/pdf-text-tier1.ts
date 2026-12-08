import { extractText } from "unpdf";
import type { CanonicalAnalyteKey } from "@/lib/extraction/deterministic-parser";
import { logger } from "@/lib/security/logger";
import { sanitizePreservingLines } from "@/lib/security/security";
import type { ExtractedLotData, MandatoryDocKey } from "@/types/audit";

/** Validated raw uploaded document buffer paired with its resolved slot key. */
export interface ExtractedDocBufferEntry {
  file: File;
  buffer: Buffer;
  mimeType: string;
  docType: MandatoryDocKey;
}

/** Document entry enriched with Tier-1 `unpdf` digital text and page count metadata. */
export interface Tier1ExtractedDoc extends ExtractedDocBufferEntry {
  extractedText: string;
  totalPages: number;
  isDigitalText: boolean;
}

/** Successful 3-tier dossier extraction bundle passed downstream to Compliance and Integrity agents. */
export interface ThreeTierExtractionOutcome {
  ok: true;
  extracted: ExtractedLotData;
  tier1Docs: Tier1ExtractedDoc[];
  analytesMap: Record<CanonicalAnalyteKey, number>;
}

/** Zero-fabrication failure response returned when mandatory Doc 04 evidence cannot be verified. */
export interface ThreeTierExtractionFailure {
  ok: false;
  status: number;
  error: string;
}

const DIGITAL_TEXT_MIN_CHARS = 30;

/**
 * Tier 1: Extracts clean Unicode text from compressed/digital PDFs via `unpdf`.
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
  } catch (err) {
    logger.warn("/api/audit", "unpdf_extract_failed", "pdf-text-tier1", {
      error: err instanceof Error ? err.message : "unknown_error",
    });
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

/**
 * Concurrently executes Tier-1 extraction across all uploaded dossier entries via `Promise.allSettled`
 * so an unexpected failure on one document degrades cleanly rather than aborting sibling documents.
 */
export async function extractAllDocsTier1Concurrent(
  entries: ExtractedDocBufferEntry[]
): Promise<Tier1ExtractedDoc[]> {
  const settled = await Promise.allSettled(
    entries.map((entry) => extractDocumentTextTier1(entry.buffer, entry.mimeType))
  );
  return entries.map((entry, idx) => {
    const item = settled.at(idx);
    if (item?.status === "fulfilled") {
      return {
        ...entry,
        extractedText: sanitizePreservingLines(item.value.text, 16000),
        totalPages: item.value.totalPages,
        isDigitalText: item.value.isDigitalText,
      };
    }
    return {
      ...entry,
      extractedText: "",
      totalPages: 0,
      isDigitalText: false,
    };
  });
}
