/**
 * Resolves audit-derived `EvidenceQuery[]` against cached per-page `pdfjs-dist` geometry
 * using context scoring, wrapped-line rectangles, and server provenance prioritization.
 */

import {
  findOccurrences,
  normalizeMatchText,
  occurrenceToRects,
  scoreOccurrence,
  type EvidenceRect,
  type PageTextIndex,
  type PdfTextItemLike,
  type PdfTextStyleLike,
  type PdfViewportLike,
  type TextOccurrence,
  type TextWidthMeasureFn,
} from "@/lib/client/pdf-evidence-locator";
import type {
  EvidenceFindingKind,
  EvidenceQuery,
  EvidenceScoreKind,
} from "@/lib/guidance/doc-highlight-queries";

/** Cached per-page geometry context captured once after canvas layout measurement. */
export interface CachedPageTextData {
  pageNumber: number;
  viewport: PdfViewportLike;
  items: ReadonlyArray<PdfTextItemLike | Record<string, unknown>>;
  styles?: Readonly<Record<string, PdfTextStyleLike>>;
  index: PageTextIndex;
  hasTextLayer: boolean;
}

/** Fully positioned PDF evidence highlight box ready for beam-synced overlay rendering. */
export interface LocatedEvidenceBox {
  id: string;
  findingId: string;
  docSlot: 1 | 2 | 3 | 4 | 5;
  kind: EvidenceFindingKind;
  tone: EvidenceQuery["tone"];
  label: string;
  value: string;
  tagLabel: string;
  pageNumber: number;
  left: number;
  top: number;
  width: number;
  height: number;
  revealTop: number;
  rects: EvidenceRect[];
}

/** Aggregate resolution outcome for a multi-page PDF document. */
export interface DocumentEvidenceResolution {
  boxes: LocatedEvidenceBox[];
  unmatchedFindingIds: string[];
  hasAnyTextLayer: boolean;
}

function toBoundaryKind(scoreKind: EvidenceScoreKind): "numeric" | "id" | "text" | "auto" {
  if (scoreKind === "residue") return "numeric";
  if (scoreKind === "id" || scoreKind === "date") return "id";
  return "auto";
}

function scoreProvenanceOverlap(occ: TextOccurrence, snippet: string | undefined): number {
  if (!snippet) return 0;
  const cleanedSnippet = normalizeMatchText(snippet).replace(/\.{3}/g, " ").replace(/\s+/g, " ").trim();
  if (cleanedSnippet.length < 4) return 0;
  if (occ.sameLineText.includes(cleanedSnippet)) {
    return 15;
  }
  const tokens = cleanedSnippet.split(" ").filter((t) => t.length >= 4 && !occ.needle.includes(t));
  if (tokens.length === 0) return 0;
  const matched = tokens.filter((t) => occ.sameLineText.includes(t) || occ.prevLineText.includes(t)).length;
  return matched >= Math.min(2, tokens.length) ? 10 : 0;
}

function findBestCandidateOnPage(
  page: CachedPageTextData,
  query: EvidenceQuery
): { occ: TextOccurrence; score: number } | null {
  if (!page.hasTextLayer) return null;
  let best: { occ: TextOccurrence; score: number } | null = null;
  const variantCount = Math.max(1, query.needleVariants.length);
  const scoreCtx = {
    kind: query.scoreKind,
    contextLabel: query.contextLabel,
    contextAliases: query.contextAliases,
    excludeTerms: query.excludeTerms,
  };

  for (let vIdx = 0; vIdx < query.needleVariants.length; vIdx += 1) {
    const variant = query.needleVariants.at(vIdx);
    if (!variant) continue;
    const occs = findOccurrences(page.index, variant, {
      kind: toBoundaryKind(query.scoreKind),
      accept: (candidate) => scoreOccurrence(candidate, scoreCtx) !== null,
    });
    for (const occ of occs) {
      const baseScore = scoreOccurrence(occ, scoreCtx);
      if (baseScore === null) continue;
      const provBoost = scoreProvenanceOverlap(occ, query.provenanceSnippet);
      const variantBias = ((variantCount - vIdx) / variantCount) * 0.5;
      const total = baseScore + provBoost + variantBias;
      if (!best || total > best.score) {
        best = { occ, score: total };
      }
    }
  }
  return best;
}

function resolveBestBoxAcrossFallbackPages(params: {
  pages: ReadonlyArray<CachedPageTextData>;
  query: EvidenceQuery;
  measure?: TextWidthMeasureFn;
}): LocatedEvidenceBox | null {
  let bestHit: { box: LocatedEvidenceBox; score: number } | null = null;
  for (const page of params.pages) {
    const candidate = findBestCandidateOnPage(page, params.query);
    if (!candidate) continue;
    const rects = occurrenceToRects(candidate.occ, page.items, page.viewport, {
      measure: params.measure,
      styles: page.index.styles,
    });
    const box = buildBoxFromRects(params.query, page.pageNumber, rects);
    if (!box) continue;
    if (!bestHit || candidate.score > bestHit.score) {
      bestHit = { box, score: candidate.score };
    }
  }
  return bestHit?.box ?? null;
}

function resolveQueryAcrossPages(params: {
  pages: ReadonlyArray<CachedPageTextData>;
  query: EvidenceQuery;
  measure?: TextWidthMeasureFn;
}): LocatedEvidenceBox | null {
  const { pages, query, measure } = params;
  const preferredPage =
    query.provenancePage && query.provenancePage >= 1
      ? pages.find((p) => p.pageNumber === query.provenancePage)
      : undefined;
  if (preferredPage) {
    const hit = resolveBestBoxAcrossFallbackPages({ pages: [preferredPage], query, measure });
    if (hit) return hit;
  }
  const fallbackPages = preferredPage
    ? pages.filter((p) => p.pageNumber !== preferredPage.pageNumber)
    : pages;
  return resolveBestBoxAcrossFallbackPages({ pages: fallbackPages, query, measure });
}

function buildBoxFromRects(
  query: EvidenceQuery,
  pageNumber: number,
  rects: EvidenceRect[]
): LocatedEvidenceBox | null {
  if (rects.length === 0) return null;
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  const right = Math.max(...rects.map((r) => r.left + r.width));
  const bottom = Math.max(...rects.map((r) => r.top + r.height));
  const revealTop = Math.min(...rects.map((r) => r.revealTop));
  return {
    id: `${query.findingId}@p${pageNumber}`,
    findingId: query.findingId,
    docSlot: query.docSlot,
    kind: query.kind,
    tone: query.tone,
    label: query.label,
    value: query.value,
    tagLabel: query.tagLabel,
    pageNumber,
    left,
    top,
    width: Math.max(2, right - left),
    height: Math.max(2, bottom - top),
    revealTop,
    rects,
  };
}

/**
 * Resolves all `EvidenceQuery` items across cached PDF pages into sorted CSS-pixel evidence boxes
 * plus explicit lists of unmatched queries for honest verification fallback.
 */
export function resolveEvidenceBoxesForDocument(params: {
  pages: ReadonlyArray<CachedPageTextData>;
  queries: ReadonlyArray<EvidenceQuery>;
  measure?: TextWidthMeasureFn;
}): DocumentEvidenceResolution {
  const { pages, queries, measure } = params;
  const hasAnyTextLayer = pages.some((p) => p.hasTextLayer);
  const boxes: LocatedEvidenceBox[] = [];
  const unmatchedFindingIds: string[] = [];

  if (!hasAnyTextLayer) {
    return {
      boxes: [],
      unmatchedFindingIds: queries.map((q) => q.findingId),
      hasAnyTextLayer: false,
    };
  }

  for (const query of queries) {
    const resolved = resolveQueryAcrossPages({ pages, query, measure });
    if (resolved) {
      boxes.push(resolved);
    } else {
      unmatchedFindingIds.push(query.findingId);
    }
  }

  boxes.sort((a, b) => a.pageNumber - b.pageNumber || a.revealTop - b.revealTop);
  return { boxes, unmatchedFindingIds, hasAnyTextLayer };
}
