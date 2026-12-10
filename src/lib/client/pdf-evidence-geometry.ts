/**
 * Viewport rectangle conversion and span merging helpers for `pdfjs-dist` text items.
 * Handles arbitrary viewport scales, non-zero `viewBox` origins, and 0/90/180/270 rotations.
 */

/** Minimal subset of a `pdfjs-dist` `TextItem` needed for geometry projection. */
export interface PdfTextItemLike {
  str: string;
  dir?: string;
  transform: ReadonlyArray<number>;
  width: number;
  height: number;
  fontName?: string;
  hasEOL?: boolean;
}

/** Font style metadata entry from `pdfjs-dist` `TextContent.styles`. */
export interface PdfTextStyleLike {
  fontFamily?: string;
  ascent?: number;
  descent?: number;
}

/** Minimal `pdfjs-dist` `PageViewport` surface needed for coordinate projection. */
export interface PdfViewportLike {
  width: number;
  height: number;
  scale?: number;
  convertToViewportPoint: (x: number, y: number) => ReadonlyArray<number> | { x: number; y: number };
}

/** Injected 2D text width measurer returning rendered width in CSS/font units. */
export type TextWidthMeasureFn = (text: string, fontFamily: string, fontSize: number) => number;

/** Options accepted by `occurrenceToRects` in place of a bare measure callback. */
export interface OccurrenceRectOptions {
  measure?: TextWidthMeasureFn;
  styles?: Readonly<Record<string, PdfTextStyleLike>>;
}

/** Projected canvas CSS-pixel rectangle plus unpadded `revealTop` threshold. */
export interface EvidenceRect {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Unpadded top edge in canvas CSS px used for monotonic beam reveal (`scanY >= revealTop`). */
  revealTop: number;
}

/** Derived user-space basis vectors and dimensions for a PDF text item. */
export interface ItemUserSpaceMetrics {
  tx: number;
  ty: number;
  ux: number;
  uy: number;
  vx: number;
  vy: number;
  fontHeight: number;
  itemWidth: number;
}

interface RawSpanRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  verticalBaseline: boolean;
}

const RECT_PADDING_PX = 2;

/** Computes unit baseline/ascender vectors and fallback-safe width/height in PDF user space. */
export function computeItemUserSpaceMetrics(item: PdfTextItemLike): ItemUserSpaceMetrics {
  const [a = 1, b = 0, c = 0, d = 1, tx = 0, ty = 0] = item.transform;
  const scaleX = Math.hypot(a, b);
  const scaleY = Math.hypot(c, d);
  const ux = scaleX > 1e-6 ? a / scaleX : 1;
  const uy = scaleX > 1e-6 ? b / scaleX : 0;
  const vx = scaleY > 1e-6 ? c / scaleY : -uy;
  const vy = scaleY > 1e-6 ? d / scaleY : ux;
  const fontHeight = item.height > 0 ? item.height : scaleY > 0 ? scaleY : 10;
  const itemWidth = item.width > 0 ? item.width : Math.max(4, item.str.length * fontHeight * 0.5);
  return { tx, ty, ux, uy, vx, vy, fontHeight, itemWidth };
}

function toPointTuple(raw: ReadonlyArray<number> | { x: number; y: number }): [number, number] {
  if (Array.isArray(raw)) {
    return [Number(raw[0] ?? 0), Number(raw[1] ?? 0)];
  }
  const obj = raw as { x: number; y: number };
  return [obj.x, obj.y];
}

function clampToRange(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function computeSubRangeRatios(params: {
  str: string;
  startChar: number;
  endChar: number;
  fontFamily: string;
  fontSize: number;
  measure?: TextWidthMeasureFn;
}): [number, number] {
  const { str, startChar, endChar, fontFamily, fontSize, measure } = params;
  const safeLen = Math.max(1, str.length);
  const clampedStart = clampToRange(startChar, 0, safeLen);
  const clampedEnd = clampToRange(endChar, clampedStart, safeLen);
  if (clampedStart === 0 && clampedEnd === safeLen) return [0, 1];

  if (measure) {
    const fullW = measure(str, fontFamily, fontSize);
    if (fullW > 0) {
      const prefixW = clampedStart > 0 ? measure(str.slice(0, clampedStart), fontFamily, fontSize) : 0;
      const upToEndW = measure(str.slice(0, clampedEnd), fontFamily, fontSize);
      return [clampToRange(prefixW / fullW, 0, 1), clampToRange(upToEndW / fullW, prefixW / fullW, 1)];
    }
  }
  return [clampedStart / safeLen, clampedEnd / safeLen];
}

function projectItemSpanRect(params: {
  item: PdfTextItemLike;
  startChar: number;
  endChar: number;
  viewport: PdfViewportLike;
  measure?: TextWidthMeasureFn;
  styles?: Readonly<Record<string, PdfTextStyleLike>>;
}): RawSpanRect {
  const { item, startChar, endChar, viewport, measure, styles } = params;
  const m = computeItemUserSpaceMetrics(item);
  const styleEntry =
    item.fontName && styles ? Object.entries(styles).find(([k]) => k === item.fontName)?.[1] : undefined;
  const fontFamily = styleEntry?.fontFamily ?? "sans-serif";
  const fontSize = Math.max(8, m.fontHeight * (viewport.scale ?? 1));
  const [r0, r1] = computeSubRangeRatios({
    str: item.str,
    startChar,
    endChar,
    fontFamily,
    fontSize,
    measure,
  });

  const s0 = m.itemWidth * r0;
  const s1 = m.itemWidth * r1;
  const desc = -0.18 * m.fontHeight;
  const asc = 0.88 * m.fontHeight;

  const corners: Array<[number, number]> = [
    toPointTuple(
      viewport.convertToViewportPoint(m.tx + m.ux * s0 + m.vx * desc, m.ty + m.uy * s0 + m.vy * desc)
    ),
    toPointTuple(
      viewport.convertToViewportPoint(m.tx + m.ux * s1 + m.vx * desc, m.ty + m.uy * s1 + m.vy * desc)
    ),
    toPointTuple(
      viewport.convertToViewportPoint(m.tx + m.ux * s0 + m.vx * asc, m.ty + m.uy * s0 + m.vy * asc)
    ),
    toPointTuple(
      viewport.convertToViewportPoint(m.tx + m.ux * s1 + m.vx * asc, m.ty + m.uy * s1 + m.vy * asc)
    ),
  ];

  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  const baseStart = toPointTuple(viewport.convertToViewportPoint(m.tx + m.ux * s0, m.ty + m.uy * s0));
  const baseEnd = toPointTuple(viewport.convertToViewportPoint(m.tx + m.ux * s1, m.ty + m.uy * s1));
  const verticalBaseline = Math.abs(baseEnd[1] - baseStart[1]) > Math.abs(baseEnd[0] - baseStart[0]) + 1;

  return {
    left: Math.min(...xs),
    top: Math.min(...ys),
    right: Math.max(...xs),
    bottom: Math.max(...ys),
    verticalBaseline,
  };
}

function canMergeSameBaseline(a: RawSpanRect, b: RawSpanRect): boolean {
  if (a.verticalBaseline !== b.verticalBaseline) return false;
  if (!a.verticalBaseline) {
    const lineH = Math.max(8, Math.min(a.bottom - a.top, b.bottom - b.top));
    const sameRow = Math.abs(a.top - b.top) <= lineH * 0.65 && Math.abs(a.bottom - b.bottom) <= lineH * 0.65;
    const xGap = Math.max(b.left - a.right, a.left - b.right);
    return sameRow && xGap <= lineH * 1.8;
  }
  const lineW = Math.max(8, Math.min(a.right - a.left, b.right - b.left));
  const sameCol = Math.abs(a.left - b.left) <= lineW * 0.65 && Math.abs(a.right - b.right) <= lineW * 0.65;
  const yGap = Math.max(b.top - a.bottom, a.top - b.bottom);
  return sameCol && yGap <= lineW * 1.8;
}

function finalizePaddedRect(raw: RawSpanRect, viewportWidth: number, viewportHeight: number): EvidenceRect {
  const revealTop = clampToRange(raw.top, 0, viewportHeight);
  const left = clampToRange(raw.left - RECT_PADDING_PX, 0, viewportWidth);
  const top = clampToRange(raw.top - RECT_PADDING_PX, 0, viewportHeight);
  const right = clampToRange(raw.right + RECT_PADDING_PX, left, viewportWidth);
  const bottom = clampToRange(raw.bottom + RECT_PADDING_PX, top, viewportHeight);
  return {
    left,
    top,
    width: Math.max(2, right - left),
    height: Math.max(2, bottom - top),
    revealTop,
  };
}

/** Converts item/character spans to merged, padded, clamped viewport CSS-pixel rectangles. */
export function convertSpansToViewportRects(params: {
  spans: ReadonlyArray<{ itemIndex: number; startChar: number; endChar: number }>;
  items: ReadonlyArray<PdfTextItemLike | Record<string, unknown>>;
  viewport: PdfViewportLike;
  measure?: TextWidthMeasureFn;
  styles?: Readonly<Record<string, PdfTextStyleLike>>;
}): EvidenceRect[] {
  const { spans, items, viewport, measure, styles } = params;
  const merged: RawSpanRect[] = [];

  for (const span of spans) {
    const rawItem = items.at(span.itemIndex);
    if (!rawItem || typeof rawItem.str !== "string" || !Array.isArray(rawItem.transform)) continue;
    const rect = projectItemSpanRect({
      item: rawItem as PdfTextItemLike,
      startChar: span.startChar,
      endChar: span.endChar,
      viewport,
      measure,
      styles,
    });
    const prev = merged.at(-1);
    if (prev && canMergeSameBaseline(prev, rect)) {
      prev.left = Math.min(prev.left, rect.left);
      prev.top = Math.min(prev.top, rect.top);
      prev.right = Math.max(prev.right, rect.right);
      prev.bottom = Math.max(prev.bottom, rect.bottom);
    } else {
      merged.push(rect);
    }
  }

  return merged.map((r) => finalizePaddedRect(r, viewport.width, viewport.height));
}
