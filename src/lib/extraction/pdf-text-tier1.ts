import { getDocumentProxy } from "unpdf";
import type { CanonicalAnalyteKey } from "@/lib/extraction/deterministic-parser";
import { logger } from "@/lib/security/logger";
import {
  MAX_EXTRACTED_TEXT_BYTES,
  MAX_PDF_PAGES,
  PDF_EXTRACTION_TIMEOUT_MS,
} from "@/lib/security/pdf-guards";
import { sanitizePreservingLines } from "@/lib/security/security";
import type { ExtractedLotData, FieldProvenance, MandatoryDocKey } from "@/types/audit";

/** Validated raw uploaded document buffer paired with its resolved slot key. */
export interface ExtractedDocBufferEntry {
  file: File;
  buffer: Buffer;
  mimeType: string;
  docType: MandatoryDocKey;
}

/** Document entry enriched with Tier-1 `unpdf` digital text, per-page text, and page count metadata. */
export interface Tier1ExtractedDoc extends ExtractedDocBufferEntry {
  extractedText: string;
  pageTexts?: string[];
  totalPages: number;
  isDigitalText: boolean;
  hiddenTextIgnoredCount?: number;
  parseFailed?: boolean;
  exceededBudgetReason?: string;
}

/** Successful 3-tier dossier extraction bundle passed downstream to Compliance and Integrity agents. */
export interface ThreeTierExtractionOutcome {
  ok: true;
  extracted: ExtractedLotData;
  tier1Docs: Tier1ExtractedDoc[];
  analytesMap: Record<CanonicalAnalyteKey, number>;
  provenance?: FieldProvenance[];
}

/** Zero-fabrication failure response returned when mandatory Doc 04 evidence cannot be verified. */
export interface ThreeTierExtractionFailure {
  ok: false;
  status: number;
  error: string;
}

const DIGITAL_TEXT_MIN_CHARS = 30;
const MIN_VISIBLE_FONT_PT = 2;
const PAGE_BOX_MARGIN_PT = 2;

function cleanExtractedPageString(raw: string): string {
  return raw
    .replace(/\u0000/g, " ")
    .replace(/[^\S\r\n]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\r\n/g, "\n")
    .trim();
}

function isTinyFontPdfItem(item: Record<string, unknown>, tx: unknown[]): boolean {
  // Derive font height along the vertical transform axis matching unpdf's text extractor.
  const scaleY = Math.hypot(Number(tx[2] ?? 0), Number(tx[3] ?? 0));
  const rawHeight = typeof item.height === "number" ? item.height : 0;
  const effectiveFontPt = scaleY > 0 ? scaleY : rawHeight;
  return effectiveFontPt > 0 && effectiveFontPt < MIN_VISIBLE_FONT_PT;
}

function isOutsidePageBoxPdfItem(tx: unknown[], pageView: number[] | null): boolean {
  if (!pageView || pageView.length !== 4) return false;
  const x = Number(tx[4] ?? 0);
  const y = Number(tx[5] ?? 0);
  const [vx0 = 0, vy0 = 0, vx1 = 1000, vy1 = 1000] = pageView;
  return (
    x < vx0 - PAGE_BOX_MARGIN_PT ||
    x > vx1 + PAGE_BOX_MARGIN_PT ||
    y < vy0 - PAGE_BOX_MARGIN_PT ||
    y > vy1 + PAGE_BOX_MARGIN_PT
  );
}

function isHiddenPdfTextItem(item: Record<string, unknown>, pageView: number[] | null): boolean {
  const str = typeof item.str === "string" ? item.str : "";
  if (!str.trim()) return false;
  const tx = Array.isArray(item.transform) ? item.transform : null;
  if (!tx || tx.length < 6) return false;
  return isTinyFontPdfItem(item, tx) || isOutsidePageBoxPdfItem(tx, pageView);
}

interface PageTextCursor {
  raw: string;
  prevEndX: number | null;
  prevY: number | null;
}

function readPdfItemGeometry(item: Record<string, unknown>) {
  const tx = Array.isArray(item.transform) && item.transform.length >= 6 ? item.transform : null;
  if (!tx) return { x: null, y: null, fontH: 10, width: 0 };
  return {
    x: Number(tx[4] ?? 0),
    y: Number(tx[5] ?? 0),
    fontH: Math.hypot(Number(tx[2] ?? 0), Number(tx[3] ?? 0)),
    width: typeof item.width === "number" ? item.width : 0,
  };
}

function pickItemSeparator(
  cursor: PageTextCursor,
  str: string,
  geom: { x: number | null; y: number | null; fontH: number }
): string {
  if (!cursor.raw || /\s$/.test(cursor.raw) || /^\s/.test(str)) return "";
  const { x, y, fontH } = geom;
  if (cursor.prevY !== null && y !== null && Math.abs(y - cursor.prevY) > Math.max(2, fontH * 0.45)) {
    return "\n";
  }
  if (x === null) return " ";
  const hasGap = cursor.prevEndX !== null && x - cursor.prevEndX > Math.max(1.2, fontH * 0.18);
  return hasGap ? " " : "";
}

function appendVisibleItemWithSpacing(cursor: PageTextCursor, item: Record<string, unknown>): void {
  const str = typeof item.str === "string" ? item.str : "";
  if (!str) {
    if (item.hasEOL === true) cursor.raw += "\n";
    return;
  }
  const geom = readPdfItemGeometry(item);
  cursor.raw += pickItemSeparator(cursor, str, geom) + str;
  if (item.hasEOL === true) cursor.raw += "\n";
  cursor.prevEndX = geom.x !== null ? geom.x + geom.width : null;
  cursor.prevY = geom.y;
}

function extractVisiblePageString(
  items: Array<Record<string, unknown>>,
  pageView: number[] | null
): { pageText: string; hiddenCount: number } {
  const cursor: PageTextCursor = { raw: "", prevEndX: null, prevY: null };
  let hiddenCount = 0;
  for (const item of items) {
    if (typeof item.str !== "string") continue;
    if (isHiddenPdfTextItem(item, pageView)) {
      hiddenCount += 1;
      continue;
    }
    appendVisibleItemWithSpacing(cursor, item);
  }
  return { pageText: cleanExtractedPageString(cursor.raw), hiddenCount };
}

interface PdfExtractInternalResult {
  text: string;
  pageTexts: string[];
  totalPages: number;
  hiddenTextIgnoredCount: number;
  parseFailed?: boolean;
  exceededBudgetReason?: string;
}

async function runWithAbortTimeout<T>(
  taskFactory: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      taskFactory(controller.signal),
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("PDF_EXTRACTION_TIMEOUT"));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function extractAllPagesFromProxy(
  buffer: Buffer | Uint8Array,
  signal: AbortSignal
): Promise<PdfExtractInternalResult> {
  const bytes = Uint8Array.from(buffer);
  const pdf = await getDocumentProxy(bytes);
  let destroyed = false;
  const destroyTask = async (): Promise<void> => {
    if (destroyed) return;
    destroyed = true;
    await pdf.loadingTask.destroy().catch(() => {});
  };
  const onAbort = () => {
    void destroyTask();
  };
  signal.addEventListener("abort", onAbort, { once: true });

  try {
    if (signal.aborted) throw new Error("PDF_EXTRACTION_TIMEOUT");
    const totalPages = pdf.numPages || 1;
    if (totalPages > MAX_PDF_PAGES) {
      return {
        text: "",
        pageTexts: [],
        totalPages,
        hiddenTextIgnoredCount: 0,
        exceededBudgetReason: `PDF has ${totalPages} pages, exceeding the ${MAX_PDF_PAGES}-page limit.`,
      };
    }

    const pageTexts: string[] = [];
    let hiddenTotal = 0;
    let totalBytes = 0;

    for (let p = 1; p <= totalPages; p++) {
      if (signal.aborted) throw new Error("PDF_EXTRACTION_TIMEOUT");
      const page = await pdf.getPage(p);
      const view = Array.isArray(page.view) ? page.view : null;
      const content = await page.getTextContent({ includeMarkedContent: false });
      const { pageText, hiddenCount } = extractVisiblePageString(
        content.items as Array<Record<string, unknown>>,
        view
      );
      hiddenTotal += hiddenCount;
      totalBytes += Buffer.byteLength(pageText, "utf8");
      if (totalBytes > MAX_EXTRACTED_TEXT_BYTES) {
        return {
          text: "",
          pageTexts: [],
          totalPages,
          hiddenTextIgnoredCount: hiddenTotal,
          exceededBudgetReason: `Extracted text exceeds the ${(MAX_EXTRACTED_TEXT_BYTES / (1024 * 1024)).toFixed(0)} MB per-document limit.`,
        };
      }
      pageTexts.push(pageText);
    }

    const cleaned = pageTexts.filter(Boolean).join("\n\n").trim();
    return {
      text: cleaned,
      pageTexts,
      totalPages,
      hiddenTextIgnoredCount: hiddenTotal,
    };
  } finally {
    signal.removeEventListener("abort", onAbort);
    await destroyTask();
  }
}

/**
 * Tier 1: Extracts clean per-page Unicode text from compressed/digital PDFs via `unpdf`
 * under strict page-count, text-size, and time budgets while ignoring tiny/off-page hidden text.
 */
export async function extractUnicodeTextFromPdf(
  buffer: Buffer | Uint8Array
): Promise<PdfExtractInternalResult> {
  try {
    return await runWithAbortTimeout(
      (signal) => extractAllPagesFromProxy(buffer, signal),
      PDF_EXTRACTION_TIMEOUT_MS
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "unknown_error";
    logger.warn("/api/audit", "unpdf_extract_failed", "pdf-text-tier1", { error: msg });
    if (msg === "PDF_EXTRACTION_TIMEOUT") {
      return {
        text: "",
        pageTexts: [],
        totalPages: 0,
        hiddenTextIgnoredCount: 0,
        exceededBudgetReason: "PDF text extraction timed out after 10 seconds.",
      };
    }
    return {
      text: "",
      pageTexts: [],
      totalPages: 0,
      hiddenTextIgnoredCount: 0,
      parseFailed: true,
    };
  }
}

/**
 * Extracts text cleanly per document without binary latin1/zlib hacks.
 */
export async function extractDocumentTextTier1(
  buffer: Buffer,
  mimeType: string
): Promise<PdfExtractInternalResult & { isDigitalText: boolean }> {
  if (!buffer || buffer.length === 0) {
    return { text: "", pageTexts: [], totalPages: 0, isDigitalText: false, hiddenTextIgnoredCount: 0 };
  }

  if (mimeType.startsWith("text/") || mimeType === "application/json") {
    const text = buffer.toString("utf8").trim();
    if (Buffer.byteLength(text, "utf8") > MAX_EXTRACTED_TEXT_BYTES) {
      return {
        text: "",
        pageTexts: [],
        totalPages: 1,
        isDigitalText: false,
        hiddenTextIgnoredCount: 0,
        exceededBudgetReason: "Extracted text exceeds the 2 MB per-document limit.",
      };
    }
    return {
      text,
      pageTexts: text ? [text] : [],
      totalPages: 1,
      isDigitalText: text.length >= DIGITAL_TEXT_MIN_CHARS,
      hiddenTextIgnoredCount: 0,
    };
  }

  const headerMagic = buffer.subarray(0, 5).toString("utf8");
  const isPdf = mimeType.includes("pdf") || headerMagic === "%PDF-";

  if (isPdf) {
    const res = await extractUnicodeTextFromPdf(buffer);
    return {
      ...res,
      isDigitalText: res.text.length >= DIGITAL_TEXT_MIN_CHARS,
    };
  }

  return { text: "", pageTexts: [], totalPages: 1, isDigitalText: false, hiddenTextIgnoredCount: 0 };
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
        pageTexts: item.value.pageTexts.map((p) => sanitizePreservingLines(p, 16000)),
        totalPages: item.value.totalPages,
        isDigitalText: item.value.isDigitalText,
        hiddenTextIgnoredCount: item.value.hiddenTextIgnoredCount,
        parseFailed: item.value.parseFailed,
        exceededBudgetReason: item.value.exceededBudgetReason,
      };
    }
    return {
      ...entry,
      extractedText: "",
      pageTexts: [],
      totalPages: 0,
      isDigitalText: false,
      hiddenTextIgnoredCount: 0,
      parseFailed: true,
    };
  });
}
