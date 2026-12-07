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
  const wordBoxes: PdfWordBox[] = [];

  for (const raw of items) {
    if (typeof raw.str !== "string" || raw.str.trim().length === 0) continue;
    if (!Array.isArray(raw.transform) || raw.transform.length < 6) continue;

    const tx = utilTransform(viewportTransform, raw.transform as number[]);
    const tx0 = tx[0] ?? 1;
    const tx1 = tx[1] ?? 0;
    const tx2 = tx[2] ?? 0;
    const tx3 = tx[3] ?? 1;
    const baselineX = tx[4] ?? 0;
    const baselineY = tx[5] ?? 0;
    const rawH = typeof raw.height === "number" ? raw.height : 0;
    const rawW = typeof raw.width === "number" ? raw.width : 0;
    const fontHeightPx = Math.max(
      9,
      Math.hypot(tx2, tx3) || Math.hypot(tx0, tx1) || rawH * viewportScale || 12
    );
    const widthPx = Math.max(8, rawW * viewportScale || raw.str.length * fontHeightPx * 0.48);

    wordBoxes.push({
      str: raw.str,
      left: baselineX,
      top: baselineY - fontHeightPx * 0.86,
      right: baselineX + widthPx,
      bottom: baselineY + fontHeightPx * 0.22,
      baselineY,
      height: fontHeightPx * 1.08,
    });
  }

  wordBoxes.sort((a, b) => {
    if (Math.abs(a.baselineY - b.baselineY) <= Math.max(5, Math.min(a.height, b.height) * 0.45)) {
      return a.left - b.left;
    }
    return a.baselineY - b.baselineY;
  });

  const lines: PdfLineCluster[] = [];
  for (const word of wordBoxes) {
    const prevLine = lines[lines.length - 1];
    const prevLast = prevLine?.spans[prevLine.spans.length - 1]?.word;
    const sameBaseline =
      prevLine && Math.abs(word.baselineY - prevLine.baselineY) <= Math.max(6, word.height * 0.48);
    const reasonableGap = prevLast ? word.left - prevLast.right < 180 : true;

    if (prevLine && sameBaseline && reasonableGap) {
      const gapPx = prevLast ? word.left - prevLast.right : 0;
      const needsSpace = gapPx > 2 && !prevLine.text.endsWith(" ") && !word.str.startsWith(" ");
      const prefix = needsSpace ? " " : "";
      const startChar = prevLine.text.length + prefix.length;
      prevLine.text += prefix + word.str;
      prevLine.spans.push({
        word,
        startChar,
        endChar: startChar + word.str.length,
      });
    } else {
      lines.push({
        text: word.str,
        baselineY: word.baselineY,
        spans: [{ word, startChar: 0, endChar: word.str.length }],
      });
    }
  }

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

  for (const q of queries) {
    const cleanNeedle = normalizeForMatch(q.term);
    if (cleanNeedle.length < 2) continue;

    for (const pageData of pages) {
      for (let lineIdx = 0; lineIdx < pageData.lines.length; lineIdx++) {
        const line = pageData.lines.at(lineIdx);
        if (!line) continue;
        const lowerLine = line.text.toLowerCase();
        const matchIdx = findTokenAwareMatchIndex(lowerLine, cleanNeedle);
        if (matchIdx === -1) continue;

        if (q.excludeLineRx && q.excludeLineRx.test(line.text)) continue;

        if (q.contextRx) {
          const contextWindow = pageData.lines
            .slice(Math.max(0, lineIdx - 3), lineIdx + 1)
            .map((l) => l.text)
            .join(" ");
          if (!q.contextRx.test(contextWindow)) continue;
        }

        const matchEnd = matchIdx + cleanNeedle.length;
        const matchedSpans = line.spans.filter((sp) => sp.endChar > matchIdx && sp.startChar < matchEnd);
        if (matchedSpans.length === 0) continue;

        let minLeft = Infinity;
        let minTop = Infinity;
        let maxRight = -Infinity;
        let maxBottom = -Infinity;

        for (const sp of matchedSpans) {
          const totalLen = Math.max(1, sp.endChar - sp.startChar);
          const clampStart = Math.max(sp.startChar, matchIdx);
          const clampEnd = Math.min(sp.endChar, matchEnd);
          const fracStart = (clampStart - sp.startChar) / totalLen;
          const fracEnd = (clampEnd - sp.startChar) / totalLen;
          const spanW = sp.word.right - sp.word.left;

          minLeft = Math.min(minLeft, sp.word.left + spanW * fracStart);
          minTop = Math.min(minTop, sp.word.top);
          maxRight = Math.max(maxRight, sp.word.left + spanW * fracEnd);
          maxBottom = Math.max(maxBottom, sp.word.bottom);
        }

        if (!Number.isFinite(minLeft) || !Number.isFinite(minTop)) continue;

        const padX = 6;
        const padY = 4;
        const leftPx = Math.max(0, minLeft - padX);
        const topPx = Math.max(0, minTop - padY);
        const widthPx = Math.max(24, maxRight - minLeft + padX * 2);
        const heightPx = Math.max(16, maxBottom - minTop + padY * 2);

        const leftPct = Math.min(92, (leftPx / pageData.viewportWidth) * 100);
        const topPct = Math.min(94, (topPx / pageData.viewportHeight) * 100);
        const widthPct = Math.min(100 - leftPct, (widthPx / pageData.viewportWidth) * 100);
        const heightPct = Math.min(100 - topPct, (heightPx / pageData.viewportHeight) * 100);

        return {
          pageNumber: pageData.pageNumber,
          numPages,
          leftPct,
          topPct,
          widthPct,
          heightPct,
          matchedText: line.text.slice(matchIdx, matchEnd).trim(),
          queryUsed: q.term,
          tagLabel: q.tagLabel,
          tone: q.tone,
        };
      }
    }
  }

  return null;
}
