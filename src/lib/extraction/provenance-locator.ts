/**
 * @module extraction/provenance-locator
 * Locates 1-based page numbers and <=120-char sanitized snippets inside Tier-1 digital PDF pages.
 */
import type { Tier1ExtractedDoc } from "@/lib/extraction/pdf-text-tier1";
import type { ExtractedAnalyte } from "@/types/audit";

const CONTROL_CHARS_RX = /[\u0000-\u001F\u007F-\u009F]+/g;
const MAX_SNIPPET_LEN = 120;

/** Strips control characters, collapses whitespace, and truncates snippets safely to <=120 chars. */
export function sanitizeProvenanceSnippet(raw: string): string {
  const cleaned = raw.replace(CONTROL_CHARS_RX, " ").replace(/\s+/g, " ").trim();
  if (cleaned.length <= MAX_SNIPPET_LEN) return cleaned;
  return `${cleaned.slice(0, MAX_SNIPPET_LEN - 3).trimEnd()}...`;
}

function getSearchablePages(doc: Tier1ExtractedDoc | undefined): string[] {
  if (!doc || !doc.isDigitalText) return [];
  if (doc.pageTexts && doc.pageTexts.length > 0) return doc.pageTexts;
  return doc.extractedText ? [doc.extractedText] : [];
}

/** Searches digital document pages in order for the first candidate term and returns its 1-based page & snippet. */
export function locateInDocPages(
  doc: Tier1ExtractedDoc | undefined,
  needles: ReadonlyArray<string>,
  fallbackText: string
): { page: number | null; rawSnippet: string } {
  const pages = getSearchablePages(doc);
  const validNeedles = needles.map((n) => n.trim()).filter((n) => n.length >= 2);
  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const pageText = pages.at(pIdx) ?? "";
    const lowerPage = pageText.toLowerCase();
    for (const needle of validNeedles) {
      const idx = lowerPage.indexOf(needle.toLowerCase());
      if (idx === -1) continue;
      const start = Math.max(0, idx - 36);
      const end = Math.min(pageText.length, idx + needle.length + 72);
      return { page: pIdx + 1, rawSnippet: sanitizeProvenanceSnippet(pageText.slice(start, end)) };
    }
  }
  return { page: null, rawSnippet: sanitizeProvenanceSnippet(fallbackText) };
}

/**
 * Matches a Doc 04 analyte strictly when BOTH its analyte name/key AND its measured reading
 * co-occur on the same page, preventing cross-page numeric false positives.
 */
export function locateAnalyteInDocPages(
  doc04: Tier1ExtractedDoc | undefined,
  analyte: ExtractedAnalyte,
  fallbackText: string
): { page: number | null; rawSnippet: string } {
  const pages = getSearchablePages(doc04);
  const nameTokens = [analyte.name, analyte.key.replace(/_/g, " ")].filter((t) => t.length >= 3);
  const numTokens =
    analyte.measuredUgKg > 0
      ? [analyte.measuredUgKg.toFixed(2), analyte.measuredUgKg.toFixed(1), String(analyte.measuredUgKg)]
      : [];

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const pageText = pages.at(pIdx) ?? "";
    const lowerPage = pageText.toLowerCase();
    const nameMatch = nameTokens
      .map((t) => ({ token: t, idx: lowerPage.indexOf(t.toLowerCase()) }))
      .find((m) => m.idx >= 0);
    if (!nameMatch) continue;
    const hasReadingOnPage =
      numTokens.length === 0 || numTokens.some((n) => lowerPage.includes(n.toLowerCase()));
    if (!hasReadingOnPage) continue;
    const start = Math.max(0, nameMatch.idx - 28);
    const end = Math.min(pageText.length, nameMatch.idx + nameMatch.token.length + 80);
    return { page: pIdx + 1, rawSnippet: sanitizeProvenanceSnippet(pageText.slice(start, end)) };
  }
  return { page: null, rawSnippet: sanitizeProvenanceSnippet(fallbackText) };
}
