import type { jsPDF as JsPdfDoc } from "jspdf";
import { PDF_RGB, splitPdfLines } from "@/lib/report/report-pdf-theme";
import type { AuditRunResult, QaVisualConfirmation } from "@/types/audit";

/** Optional Human-in-the-Loop Quality Manager attestation stamped onto the PDF certificate. */
export interface QaSignOffAttestation {
  reviewerName?: string;
  attested?: boolean;
  attestedAt?: string;
  visualConfirmations?: QaVisualConfirmation[];
}

/** Layout context passed to modular PDF section renderers. */
export interface PdfRenderContext {
  doc: JsPdfDoc;
  pageWidth: number;
  pageHeight: number;
  margin: number;
  contentWidth: number;
  boxLeftPad: number;
  boxInnerWidth: number;
  maxBodyBottomY: number;
  contHeaderBarH: number;
  getY: () => number;
  setY: (nextY: number) => void;
  addY: (delta: number) => void;
  paintWarmCanvas: () => void;
  ensureSpace: (neededHeight: number) => void;
}

function encodeUtf16Escape(charCode: number): string {
  return `\\u${charCode.toString(16).toUpperCase().padStart(4, "0")}`;
}

/** Normalizes text for PDF Type1 WinAnsi fonts with fixed-width UTF-16 `\uXXXX` escaping matching filename sanitization. */
export function sanitizePdfText(raw: string): string {
  const normalized = raw
    .replace(/\\/g, "\\\\")
    .replace(/₹\s*/g, "INR ")
    .replace(/≤/g, "<=")
    .replace(/≥/g, ">=")
    .replace(/→/g, "->")
    .replace(/—/g, "-")
    .replace(/–/g, "-")
    .replace(/•/g, "-");
  let out = "";
  for (let i = 0; i < normalized.length; i++) {
    const cu = normalized.charCodeAt(i);
    const ch = normalized.charAt(i);
    const printableAscii = cu <= 0x7e && cu >= 0x20;
    const latin1Ext = cu >= 0xa0 && cu <= 0xff;
    const whitespace = ch === "\n" || ch === "\r" || ch === "\t";
    out += printableAscii || latin1Ext || whitespace ? ch : encodeUtf16Escape(cu);
  }
  return out;
}

function escapeFilenameChar(raw: string, index: number): string {
  const cu = raw.charCodeAt(index);
  if (cu === 0x5c) return "\\\\";
  if (cu === 0x22) return '\\"';
  if (cu >= 0x21 && cu <= 0x7e) return raw.charAt(index);
  return encodeUtf16Escape(cu);
}

/** Lossless fixed-width UTF-16 filename encoding preventing BMP/astral collisions and wrapping separator loss. */
export function sanitizePdfFilename(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    out += escapeFilenameChar(raw, i);
  }
  return out;
}

/** Computes a lowercase hex SHA-256 tamper seal digest using the Web Crypto API when available. */
export async function computeClientSha256Hex(payload: string): Promise<string> {
  if (typeof window !== "undefined" && window.crypto?.subtle) {
    const data = new TextEncoder().encode(payload);
    const digest = await window.crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  return "unavailable";
}

function getNitrofuranGroupHits(audit: AuditRunResult) {
  const keys = new Set(["nitrofurans", "aoz", "amoz", "ahd", "sem"]);
  return audit.extracted.labAnalytesUgKg.filter((a) => keys.has(a.key));
}

/** Returns `true` when an analyte or nitrofuran group had explicitly detected/printed Doc 04 evidence. */
export function isAnalytePrinted(audit: AuditRunResult, key: string): boolean {
  const isLegacyUnprovenanced = audit.extracted.ephtIssueDateVerified === undefined;
  if (key === "nitrofurans") {
    const hits = getNitrofuranGroupHits(audit);
    if (hits.some((h) => h.measuredUgKg > 0)) return true;
    return !isLegacyUnprovenanced && hits.some((h) => h.explicitlyPrinted === true);
  }
  const hit = audit.extracted.labAnalytesUgKg.find((a) => a.key === key);
  if (hit) {
    if (hit.measuredUgKg > 0) return true;
    return !isLegacyUnprovenanced && hit.explicitlyPrinted === true;
  }
  return false;
}

/** Retrieves the maximum measured residue (`µg/kg`) for a canonical analyte or nitrofuran group. */
export function getAnalyteValue(audit: AuditRunResult, key: string): number {
  if (key === "nitrofurans") {
    const hits = getNitrofuranGroupHits(audit);
    if (hits.length === 0) return 0;
    return Math.max(...hits.map((h) => h.measuredUgKg));
  }
  const hit = audit.extracted.labAnalytesUgKg.find((a) => a.key === key);
  return hit ? hit.measuredUgKg : 0;
}

/** Formats numeric residue values into PDF table strings (`0.00 (ND)` or `X.XX µg/kg`). */
export function formatAnalyteCell(val: number): string {
  if (val <= 0) return "0.00 (ND)";
  return `${val.toFixed(val >= 10 ? 1 : 2)} µg/kg`;
}

/** Formats a market threshold comparison cell (`limit · PASS/FAIL`) for certificate tables. */
export function formatMarketThresholdCell(val: number, limit: number): string {
  const pass = val <= limit;
  const limText = limit === 0 ? "0.00 ND" : limit < 1 ? limit.toFixed(2) : limit.toFixed(0);
  return `${limText} · ${pass ? "PASS" : "FAIL"}`;
}

/** Creates measured page-break, Warm Coastal canvas, and continuation header helpers for a `jsPDF` instance. */
export function createPdfLayoutContext(doc: JsPdfDoc, audit: AuditRunResult): PdfRenderContext {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const boxLeftPad = 5;
  const boxRightPad = 9;
  const boxInnerWidth = contentWidth - boxLeftPad - boxRightPad;
  const maxBodyBottomY = 272;

  const paintWarmCanvas = () => {
    doc.setFillColor(...PDF_RGB.warmCanvas);
    doc.rect(0, 0, pageWidth, pageHeight, "F");
  };

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  const contLeftLines = splitPdfLines(doc, sanitizePdfText(`AquaGate · Lot ${audit.lotId} (Continued)`), 108);
  doc.setFont("courier", "normal");
  doc.setFontSize(8);
  const contRightLines = splitPdfLines(doc, sanitizePdfText(audit.farmId), 64);
  const contHeaderBarH = Math.max(12, 6 + Math.max(contLeftLines.length, contRightLines.length) * 3.8);

  let y = 0;

  const ensureSpace = (neededHeight: number) => {
    if (y + neededHeight <= maxBodyBottomY) return;
    doc.addPage();
    paintWarmCanvas();
    doc.setFillColor(...PDF_RGB.headerFill);
    doc.rect(0, 0, pageWidth, contHeaderBarH, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(...PDF_RGB.surfaceCream);
    doc.text(contLeftLines, margin, 7.2);
    doc.setFont("courier", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...PDF_RGB.borderSand);
    doc.text(contRightLines, pageWidth - margin, 7.2, { align: "right" });
    y = contHeaderBarH + 6;
  };

  return {
    doc,
    pageWidth,
    pageHeight,
    margin,
    contentWidth,
    boxLeftPad,
    boxInnerWidth,
    maxBodyBottomY,
    contHeaderBarH,
    getY: () => y,
    setY: (nextY: number) => {
      y = nextY;
    },
    addY: (delta: number) => {
      y += delta;
    },
    paintWarmCanvas,
    ensureSpace,
  };
}
