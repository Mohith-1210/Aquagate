/** Positioned text token box computed in PDF canvas CSS pixels. */
interface PdfWordBox {
  str: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  baselineY: number;
  height: number;
}

/** Clustered single visual line of PDF text tokens along a shared baseline. */
export interface PdfLineCluster {
  text: string;
  baselineY: number;
  spans: Array<{
    word: PdfWordBox;
    startChar: number;
    endChar: number;
  }>;
}

/** Per-page extracted text coordinates used to pinpoint audit highlights on rendered canvases. */
export interface ExtractedPdfPageData {
  pageNumber: number;
  viewportWidth: number;
  viewportHeight: number;
  lines: PdfLineCluster[];
  hasTextLayer: boolean;
}

/** Normalized percentage bounding box of an extracted highlight inside its PDF viewport. */
export interface LocatedHighlightBox {
  pageNumber: number;
  numPages: number;
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
  matchedText: string;
  queryUsed: string;
  tagLabel: string;
  tone: "terracotta" | "sage" | "ochre" | "crimson";
}

/** Ordered search query and annotation metadata for locating evidence inside a document. */
export interface CandidateQuery {
  term: string;
  tagLabel: string;
  tone: "terracotta" | "sage" | "ochre" | "crimson";
  /** Optional contextual pattern required on the matched line or preceding 3 lines (prevents unrelated numeric matches). */
  contextRx?: RegExp;
  /** Optional exclusion pattern rejecting reference limits / RPA thresholds when locating measured values. */
  excludeLineRx?: RegExp;
}

function normalizeForMatch(input: string): string {
  return input.toLowerCase().replace(/\s+/g, " ").trim();
}

function resolvePdfWordHeightPx(tx: number[], rawHeight: unknown, viewportScale: number): number {
  const rawH = typeof rawHeight === "number" ? rawHeight : 0;
  const rotScale = Math.hypot(tx[2] ?? 0, tx[3] ?? 1) || Math.hypot(tx[0] ?? 1, tx[1] ?? 0);
  return Math.max(9, rotScale || rawH * viewportScale || 12);
}

function extractPdfWordBox(
  raw: Record<string, unknown>,
  viewportTransform: number[],
  viewportScale: number,
  utilTransform: (m1: number[], m2: number[]) => number[]
): PdfWordBox | null {
  if (typeof raw.str !== "string" || raw.str.trim().length === 0) return null;
  if (!Array.isArray(raw.transform) || raw.transform.length < 6) return null;

  const tx = utilTransform(viewportTransform, raw.transform as number[]);
  const fontHeightPx = resolvePdfWordHeightPx(tx, raw.height, viewportScale);
  const rawW = typeof raw.width === "number" ? raw.width : 0;
  const scaledW = rawW * viewportScale;
  const widthPx = Math.max(8, scaledW > 0 ? scaledW : raw.str.length * fontHeightPx * 0.48);
  const baselineX = tx[4] ?? 0;
  const baselineY = tx[5] ?? 0;

  return {
    str: raw.str,
    left: baselineX,
    top: baselineY - fontHeightPx * 0.86,
    right: baselineX + widthPx,
    bottom: baselineY + fontHeightPx * 0.22,
    baselineY,
    height: fontHeightPx * 1.08,
  };
}

function appendWordToClusters(lines: PdfLineCluster[], word: PdfWordBox): void {
  const prevLine = lines.at(-1);
  const prevLast = prevLine?.spans.at(-1)?.word;
  const sameBaseline =
    Boolean(prevLine) &&
    Math.abs(word.baselineY - (prevLine?.baselineY ?? 0)) <= Math.max(6, word.height * 0.48);
  const reasonableGap = prevLast ? word.left - prevLast.right < 180 : true;

  if (prevLine && sameBaseline && reasonableGap) {
    const gapPx = prevLast ? word.left - prevLast.right : 0;
    const needsSpace = gapPx > 2 && !prevLine.text.endsWith(" ") && !word.str.startsWith(" ");
    const prefix = needsSpace ? " " : "";
    const startChar = prevLine.text.length + prefix.length;
    prevLine.text += prefix + word.str;
    prevLine.spans.push({ word, startChar, endChar: startChar + word.str.length });
    return;
  }
  lines.push({
    text: word.str,
    baselineY: word.baselineY,
    spans: [{ word, startChar: 0, endChar: word.str.length }],
  });
}

/**
 * Reconstructs visual text lines from raw `pdfjs-dist` text content items,
 * clustering adjacent tokens within shared baseline tolerances.
 */
export function buildPdfLineClusters(
  items: Array<Record<string, unknown>>,
  viewportTransform: number[],
  viewportScale: number,
  utilTransform: (m1: number[], m2: number[]) => number[]
): PdfLineCluster[] {
  const wordBoxes = items
    .map((raw) => extractPdfWordBox(raw, viewportTransform, viewportScale, utilTransform))
    .filter((b): b is PdfWordBox => b !== null);

  wordBoxes.sort((a, b) => {
    const sameRow = Math.abs(a.baselineY - b.baselineY) <= Math.max(5, Math.min(a.height, b.height) * 0.45);
    return sameRow ? a.left - b.left : a.baselineY - b.baselineY;
  });

  const lines: PdfLineCluster[] = [];
  for (const word of wordBoxes) appendWordToClusters(lines, word);
  return lines;
}

function findTokenAwareMatchIndex(haystack: string, needle: string): number {
  const isLeadingDigit = /^\d/.test(needle);
  const isTrailingDigit = /\d$/.test(needle);
  let fromIndex = 0;

  while (fromIndex <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, fromIndex);
    if (idx === -1) return -1;

    const prevCh = idx > 0 ? haystack.charAt(idx - 1) : "";
    const nextIdx = idx + needle.length;
    const nextCh = nextIdx < haystack.length ? haystack.charAt(nextIdx) : "";

    const badPrefix = isLeadingDigit && /[\d.]/.test(prevCh);
    const badSuffix = isTrailingDigit && /[\d.]/.test(nextCh);

    if (!badPrefix && !badSuffix) {
      return idx;
    }
    fromIndex = idx + 1;
  }

  return -1;
}

function buildHighlightBoxFromLine(params: {
  pageData: ExtractedPdfPageData;
  lineIdx: number;
  cleanNeedle: string;
  query: CandidateQuery;
  numPages: number;
}): LocatedHighlightBox | null {
  const { pageData, lineIdx, cleanNeedle, query: q, numPages } = params;
  const line = pageData.lines.at(lineIdx);
  if (!line) return null;
  const matchIdx = findTokenAwareMatchIndex(line.text.toLowerCase(), cleanNeedle);
  if (matchIdx === -1 || q.excludeLineRx?.test(line.text)) return null;

  if (q.contextRx) {
    const contextWindow = pageData.lines
      .slice(Math.max(0, lineIdx - 3), lineIdx + 1)
      .map((l) => l.text)
      .join(" ");
    if (!q.contextRx.test(contextWindow)) return null;
  }

  const matchEnd = matchIdx + cleanNeedle.length;
  const matchedSpans = line.spans.filter((sp) => sp.endChar > matchIdx && sp.startChar < matchEnd);
  if (matchedSpans.length === 0) return null;

  let minLeft = Infinity;
  let minTop = Infinity;
  let maxRight = -Infinity;
  let maxBottom = -Infinity;

  for (const sp of matchedSpans) {
    const totalLen = Math.max(1, sp.endChar - sp.startChar);
    const fracStart = (Math.max(sp.startChar, matchIdx) - sp.startChar) / totalLen;
    const fracEnd = (Math.min(sp.endChar, matchEnd) - sp.startChar) / totalLen;
    const spanW = sp.word.right - sp.word.left;
    minLeft = Math.min(minLeft, sp.word.left + spanW * fracStart);
    minTop = Math.min(minTop, sp.word.top);
    maxRight = Math.max(maxRight, sp.word.left + spanW * fracEnd);
    maxBottom = Math.max(maxBottom, sp.word.bottom);
  }
  if (!Number.isFinite(minLeft) || !Number.isFinite(minTop)) return null;

  const leftPx = Math.max(0, minLeft - 6);
  const topPx = Math.max(0, minTop - 4);
  const leftPct = Math.min(92, (leftPx / pageData.viewportWidth) * 100);
  const topPct = Math.min(94, (topPx / pageData.viewportHeight) * 100);
  return {
    pageNumber: pageData.pageNumber,
    numPages,
    leftPct,
    topPct,
    widthPct: Math.min(100 - leftPct, (Math.max(24, maxRight - minLeft + 12) / pageData.viewportWidth) * 100),
    heightPct: Math.min(100 - topPct, (Math.max(16, maxBottom - minTop + 8) / pageData.viewportHeight) * 100),
    matchedText: line.text.slice(matchIdx, matchEnd).trim(),
    queryUsed: q.term,
    tagLabel: q.tagLabel,
    tone: q.tone,
  };
}

function findFirstMatchForQueryAcrossPages(
  pages: ExtractedPdfPageData[],
  cleanNeedle: string,
  query: CandidateQuery,
  numPages: number
): LocatedHighlightBox | null {
  for (const pageData of pages) {
    for (let lineIdx = 0; lineIdx < pageData.lines.length; lineIdx++) {
      const hit = buildHighlightBoxFromLine({ pageData, lineIdx, cleanNeedle, query, numPages });
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * Searches extracted PDF line clusters across pages for the highest-priority
 * candidate query and converts matching character spans into percentage coordinates.
 */
export function locateBestTextBoxAcrossPages(
  pages: ExtractedPdfPageData[],
  queries: CandidateQuery[],
  numPages: number
): LocatedHighlightBox | null {
  if (pages.length === 0 || queries.length === 0) return null;

  for (const query of queries) {
    const cleanNeedle = normalizeForMatch(query.term);
    if (cleanNeedle.length < 2) continue;
    const hit = findFirstMatchForQueryAcrossPages(pages, cleanNeedle, query, numPages);
    if (hit) return hit;
  }
  return null;
}
