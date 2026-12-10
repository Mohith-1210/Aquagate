/**
 * Pure PDF text-layer indexer, context-aware occurrence matcher/scorer, and viewport locator.
 * Drives evidence highlights strictly from `pdfjs-dist` `getTextContent` geometry with zero DOM coupling.
 */

import {
  computeItemUserSpaceMetrics,
  convertSpansToViewportRects,
  type EvidenceRect,
  type OccurrenceRectOptions,
  type PdfTextItemLike,
  type PdfTextStyleLike,
  type PdfViewportLike,
  type TextWidthMeasureFn,
} from "./pdf-evidence-geometry";
import { normalizeMatchText } from "./pdf-evidence-matcher";

export type {
  EvidenceRect,
  OccurrenceRectOptions,
  PdfTextItemLike,
  PdfTextStyleLike,
  PdfViewportLike,
  TextWidthMeasureFn,
} from "./pdf-evidence-geometry";
export {
  findOccurrences,
  normalizeMatchText,
  scoreOccurrence,
  type FindOccurrencesOptions,
  type OccurrenceScoreContext,
} from "./pdf-evidence-matcher";
export {
  placePills,
  type CanvasRect,
  type PillAnchorBox,
  type PillDimensions,
  type PillSizeLookup,
  type PlacedPill,
} from "./pdf-pill-placer";

/** Maximum normalized characters indexed per PDF page to bound memory and runtime. */
export const MAX_PAGE_INDEX_CHARS = 200_000;

/** Source item and character bounds mapped back to `pdfjs-dist` `TextItem` entries. */
export interface CharSourceEntry {
  itemIndex: number;
  charOffset: number;
  charEndOffset: number;
}

/** Normalized per-item coordinate metadata used for same-line and previous-line scoring. */
export interface IndexedItemMeta {
  itemIndex: number;
  order: number;
  normStr: string;
  normStartIdx: number;
  perpCoord: number;
  alongCoord: number;
  lineHeight: number;
  tx: number;
  ty: number;
  ux: number;
  uy: number;
  itemWidth: number;
  hasEOL: boolean;
}

/** Indexed text structure built once per PDF page from `getTextContent`. */
export interface PageTextIndex {
  text: string;
  normText: string;
  collapsedText: string;
  collapsedToNormIdx: number[];
  charMap: CharSourceEntry[];
  itemsMeta: IndexedItemMeta[];
  itemMetaByIndex: Map<number, IndexedItemMeta>;
  styles?: Readonly<Record<string, PdfTextStyleLike>>;
  truncated: boolean;
}

/** Character and item span of one candidate match returned by `findOccurrences`. */
export interface TextOccurrence {
  matchedText: string;
  needle: string;
  itemSpans: Array<{ itemIndex: number; startChar: number; endChar: number }>;
  readingOrder: number;
  lineY: number;
  lineHeight: number;
  sameLineText: string;
  precedingSameLineText: string;
  prevLineText: string;
}

/** Result of `analyzePageText` indicating whether vector text exists on a PDF page. */
export interface PageTextAnalysis {
  hasTextLayer: boolean;
  nonWhitespaceItems: number;
  totalCharacters: number;
}

/** Inspects raw `pdfjs-dist` `getTextContent` items to detect whether a real vector text layer exists. */
export function analyzePageText(textContent: {
  items: ReadonlyArray<Record<string, unknown>>;
}): PageTextAnalysis {
  let nonWhitespaceItems = 0;
  let totalCharacters = 0;

  for (const item of textContent.items) {
    if (typeof item.str !== "string") continue;
    const trimmed = item.str.trim();
    if (trimmed.length === 0) continue;
    nonWhitespaceItems += 1;
    totalCharacters += trimmed.length;
  }

  return {
    hasTextLayer: nonWhitespaceItems > 0,
    nonWhitespaceItems,
    totalCharacters,
  };
}

function isValidTextItem(raw: Record<string, unknown>): raw is PdfTextItemLike & Record<string, unknown> {
  return (
    typeof raw.str === "string" &&
    raw.str.trim().length > 0 &&
    Array.isArray(raw.transform) &&
    raw.transform.length >= 6
  );
}

function shouldInsertGapSpace(prev: IndexedItemMeta | undefined, curr: IndexedItemMeta): boolean {
  if (!prev) return false;
  if (prev.hasEOL) return true;
  const dx = curr.tx - (prev.tx + prev.ux * prev.itemWidth);
  const dy = curr.ty - (prev.ty + prev.uy * prev.itemWidth);
  const alongGap = dx * prev.ux + dy * prev.uy;
  const perpShift = Math.abs(-dx * prev.uy + dy * prev.ux);
  if (perpShift > prev.lineHeight * 0.45) return true;
  if (alongGap > prev.lineHeight * 0.3) return true;
  return alongGap < -prev.lineHeight * 0.5;
}

function buildCollapsedIndex(normText: string): { collapsedText: string; collapsedToNormIdx: number[] } {
  let collapsedText = "";
  const collapsedToNormIdx: number[] = [];
  let inSpace = false;

  for (let i = 0; i < normText.length; i += 1) {
    const ch = normText.charAt(i);
    if (/\s/.test(ch)) {
      if (!inSpace && collapsedText.length > 0) {
        collapsedText += " ";
        collapsedToNormIdx.push(i);
        inSpace = true;
      }
    } else {
      collapsedText += ch;
      collapsedToNormIdx.push(i);
      inSpace = false;
    }
  }
  if (collapsedText.endsWith(" ")) {
    collapsedText = collapsedText.slice(0, -1);
    collapsedToNormIdx.pop();
  }
  return { collapsedText, collapsedToNormIdx };
}

function appendNormalizedItemChars(params: {
  rawStr: string;
  itemIndex: number;
  normChars: string[];
  charMap: CharSourceEntry[];
  limit: number;
}): boolean {
  const { rawStr, itemIndex, normChars, charMap, limit } = params;
  let idx = 0;
  while (idx < rawStr.length) {
    if (normChars.length >= limit) return true;
    const cp = rawStr.codePointAt(idx);
    const step = cp !== undefined && cp > 0xffff ? 2 : 1;
    const rawUnit = rawStr.slice(idx, idx + step);
    const cleaned = normalizeMatchText(rawUnit);
    for (let k = 0; k < cleaned.length; k += 1) {
      if (normChars.length >= limit) return true;
      normChars.push(cleaned.charAt(k));
      charMap.push({ itemIndex, charOffset: idx, charEndOffset: idx + step });
    }
    idx += step;
  }
  return false;
}

/** Builds a bounded character-mapped text index from `pdfjs-dist` `TextItem` entries. */
export function buildPageTextIndex(
  items: ReadonlyArray<PdfTextItemLike | Record<string, unknown>>,
  styles?: Readonly<Record<string, PdfTextStyleLike>>
): PageTextIndex {
  const normChars: string[] = [];
  const rawParts: string[] = [];
  const charMap: CharSourceEntry[] = [];
  const itemsMeta: IndexedItemMeta[] = [];
  const itemMetaByIndex = new Map<number, IndexedItemMeta>();
  let truncated = false;

  for (let i = 0; i < items.length; i += 1) {
    const raw = items.at(i);
    if (!raw || !isValidTextItem(raw as Record<string, unknown>)) continue;
    const item = raw as PdfTextItemLike;
    const metrics = computeItemUserSpaceMetrics(item);
    const meta: IndexedItemMeta = {
      itemIndex: i,
      order: itemsMeta.length,
      normStr: normalizeMatchText(item.str),
      normStartIdx: normChars.length,
      perpCoord: -metrics.tx * metrics.uy + metrics.ty * metrics.ux,
      alongCoord: metrics.tx * metrics.ux + metrics.ty * metrics.uy,
      lineHeight: metrics.fontHeight,
      tx: metrics.tx,
      ty: metrics.ty,
      ux: metrics.ux,
      uy: metrics.uy,
      itemWidth: metrics.itemWidth,
      hasEOL: Boolean(item.hasEOL),
    };

    if (shouldInsertGapSpace(itemsMeta.at(-1), meta) && normChars.length < MAX_PAGE_INDEX_CHARS) {
      normChars.push(" ");
      rawParts.push(" ");
      charMap.push({ itemIndex: -1, charOffset: -1, charEndOffset: -1 });
      meta.normStartIdx = normChars.length;
    }

    itemsMeta.push(meta);
    itemMetaByIndex.set(i, meta);
    rawParts.push(item.str);

    if (
      appendNormalizedItemChars({
        rawStr: item.str,
        itemIndex: i,
        normChars,
        charMap,
        limit: MAX_PAGE_INDEX_CHARS,
      })
    ) {
      truncated = true;
      break;
    }
  }

  const normText = normChars.join("");
  const { collapsedText, collapsedToNormIdx } = buildCollapsedIndex(normText);
  return {
    text: rawParts.join(""),
    normText,
    collapsedText,
    collapsedToNormIdx,
    charMap,
    itemsMeta,
    itemMetaByIndex,
    styles,
    truncated,
  };
}

/**
 * Converts a matched `TextOccurrence` into one or more viewport CSS-pixel rectangles,
 * keeping wrapped lines distinct and scaling partial items via injected `measure`.
 */
export function occurrenceToRects(
  occurrence: TextOccurrence,
  items: ReadonlyArray<PdfTextItemLike | Record<string, unknown>>,
  viewport: PdfViewportLike,
  measureOrOpts?: TextWidthMeasureFn | OccurrenceRectOptions
): EvidenceRect[] {
  const measure = typeof measureOrOpts === "function" ? measureOrOpts : measureOrOpts?.measure;
  const styles = typeof measureOrOpts === "function" ? undefined : measureOrOpts?.styles;
  return convertSpansToViewportRects({
    spans: occurrence.itemSpans,
    items,
    viewport,
    measure,
    styles,
  });
}
