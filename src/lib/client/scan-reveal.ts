/**
 * Pure deterministic scan state machine and monotonic O(1) pointer reveal controller.
 * Ensures boxes and reasoning rows reveal strictly when the scan beam reaches `box.revealTop`.
 */

/** Discrete inspection lifecycle stage for the active document or overall 5-doc session. */
export type DocumentScanStatus = "IDLE" | "LOADING" | "SCANNING" | "PAGE_DONE" | "DOC_DONE" | "ALL_DONE";

/** Minimal box projection required by the monotonic scan reveal engine. */
export interface ScanRevealBox {
  id: string;
  findingId: string;
  pageNumber: number;
  revealTop: number;
}

/** Snapshot of an active document scan across multi-page canvases. */
export interface ScanRevealState {
  sessionId: number;
  docIndex: number;
  requestId: number;
  status: DocumentScanStatus;
  currentPage: number;
  totalPages: number;
  canvasHeight: number;
  scanY: number;
  pageStartTimestampMs: number | null;
  pageDurationMs: number;
  reducedMotion: boolean;
  hasTextLayer: boolean;
  sortedBoxes: ReadonlyArray<ScanRevealBox>;
  revealCursor: number;
  revealedIds: ReadonlySet<string>;
}

const MIN_PAGE_DURATION_MS = 1400;
const MAX_PAGE_DURATION_MS = 3600;
const DURATION_MS_PER_PX = 2.2;

/** Computes linear scan duration in ms (`clamp(1400, 3600, canvasHeight * 2.2)`). */
export function computePageScanDurationMs(canvasHeight: number): number {
  const raw = Math.round(canvasHeight * DURATION_MS_PER_PX);
  return Math.min(MAX_PAGE_DURATION_MS, Math.max(MIN_PAGE_DURATION_MS, raw));
}

/** Remaps current `scanY` proportionally when container/canvas height changes mid-scan. */
export function remapScanYOnResize(prevScanY: number, prevHeight: number, nextHeight: number): number {
  if (prevHeight <= 0 || nextHeight <= 0) return 0;
  const ratio = Math.min(1, Math.max(0, prevScanY / prevHeight));
  return ratio * nextHeight;
}

/** Sorts boxes ascending by `(pageNumber, revealTop)` for single-pass pointer scanning. */
export function sortRevealBoxes(boxes: ReadonlyArray<ScanRevealBox>): ScanRevealBox[] {
  return [...boxes].sort((a, b) => a.pageNumber - b.pageNumber || a.revealTop - b.revealTop);
}

/** Computes every revealed `findingId` from the current scan page, `scanY`, and document status. */
export function computeRevealedIds(params: {
  sortedBoxes: ReadonlyArray<ScanRevealBox>;
  currentPage: number;
  scanY: number;
  status: DocumentScanStatus;
}): { revealedIds: Set<string>; nextCursor: number } {
  const { sortedBoxes, currentPage, scanY, status } = params;
  const revealedIds = new Set<string>();
  if (status === "IDLE" || status === "LOADING") {
    return { revealedIds, nextCursor: 0 };
  }
  if (status === "DOC_DONE" || status === "ALL_DONE") {
    for (const box of sortedBoxes) revealedIds.add(box.findingId);
    return { revealedIds, nextCursor: sortedBoxes.length };
  }

  let cursor = 0;
  for (const box of sortedBoxes) {
    if (box.pageNumber < currentPage) {
      revealedIds.add(box.findingId);
      cursor += 1;
      continue;
    }
    if (box.pageNumber === currentPage) {
      if (status === "PAGE_DONE" || scanY >= box.revealTop) {
        revealedIds.add(box.findingId);
        cursor += 1;
      } else {
        break;
      }
      continue;
    }
    break;
  }
  return { revealedIds, nextCursor: cursor };
}

/** Creates an initial `IDLE` scan state for a session. */
export function createInitialScanState(sessionId: number, reducedMotion: boolean): ScanRevealState {
  return {
    sessionId,
    docIndex: 0,
    requestId: 0,
    status: "IDLE",
    currentPage: 1,
    totalPages: 1,
    canvasHeight: 0,
    scanY: 0,
    pageStartTimestampMs: null,
    pageDurationMs: MIN_PAGE_DURATION_MS,
    reducedMotion,
    hasTextLayer: true,
    sortedBoxes: [],
    revealCursor: 0,
    revealedIds: new Set(),
  };
}

/** Enters `LOADING` for `(docIndex, requestId)` with zero revealed boxes and beam hidden. */
export function beginDocumentLoading(params: {
  prev: ScanRevealState;
  docIndex: number;
  requestId: number;
  reducedMotion: boolean;
}): ScanRevealState {
  return {
    ...params.prev,
    docIndex: params.docIndex,
    requestId: params.requestId,
    status: "LOADING",
    currentPage: 1,
    totalPages: 1,
    canvasHeight: 0,
    scanY: 0,
    pageStartTimestampMs: null,
    reducedMotion: params.reducedMotion,
    hasTextLayer: true,
    sortedBoxes: [],
    revealCursor: 0,
    revealedIds: new Set(),
  };
}

/**
 * Transitions from `LOADING` once page 1 canvas geometry and boxes are ready.
 * Ignores stale async responses (`requestId !== prev.requestId`).
 * Skips straight to `DOC_DONE` when `reducedMotion` or `!hasTextLayer`.
 */
export function startDocumentScan(params: {
  prev: ScanRevealState;
  requestId: number;
  totalPages: number;
  canvasHeight: number;
  hasTextLayer: boolean;
  boxes: ReadonlyArray<ScanRevealBox>;
  nowMs: number;
}): ScanRevealState {
  const { prev, requestId, totalPages, canvasHeight, hasTextLayer, boxes, nowMs } = params;
  if (requestId !== prev.requestId) return prev;

  const sortedBoxes = sortRevealBoxes(boxes);
  if (prev.reducedMotion || !hasTextLayer) {
    const status: DocumentScanStatus = "DOC_DONE";
    const { revealedIds, nextCursor } = computeRevealedIds({
      sortedBoxes,
      currentPage: totalPages,
      scanY: canvasHeight,
      status,
    });
    return {
      ...prev,
      status,
      currentPage: 1,
      totalPages,
      canvasHeight,
      hasTextLayer,
      sortedBoxes,
      scanY: 0,
      pageStartTimestampMs: null,
      pageDurationMs: 0,
      revealCursor: nextCursor,
      revealedIds,
    };
  }

  return {
    ...prev,
    status: "SCANNING",
    currentPage: 1,
    totalPages,
    canvasHeight,
    hasTextLayer,
    sortedBoxes,
    scanY: 0,
    pageStartTimestampMs: nowMs,
    pageDurationMs: computePageScanDurationMs(canvasHeight),
    revealCursor: 0,
    revealedIds: new Set(),
  };
}

/** Updates linear `scanY` for the current `requestAnimationFrame` timestamp and advances reveals monotonically. */
export function advanceScanFrame(
  prev: ScanRevealState,
  nowMs: number
): { state: ScanRevealState; pointerAdvanced: boolean; pageCompleted: boolean } {
  if (prev.status !== "SCANNING" || prev.pageStartTimestampMs === null || prev.canvasHeight <= 0) {
    return { state: prev, pointerAdvanced: false, pageCompleted: false };
  }

  const duration = Math.max(1, prev.pageDurationMs);
  const progress = Math.min(1, Math.max(0, (nowMs - prev.pageStartTimestampMs) / duration));
  const scanY = progress * prev.canvasHeight;
  const pageCompleted = progress >= 1;

  let cursor = prev.revealCursor;
  const { sortedBoxes, currentPage } = prev;
  while (cursor < sortedBoxes.length) {
    const nextBox = sortedBoxes.at(cursor);
    if (!nextBox || nextBox.pageNumber > currentPage) break;
    if (nextBox.pageNumber === currentPage && !pageCompleted && scanY < nextBox.revealTop) break;
    cursor += 1;
  }

  const pointerAdvanced = cursor > prev.revealCursor;
  const revealedIds = pointerAdvanced ? new Set(prev.revealedIds) : (prev.revealedIds as Set<string>);
  if (pointerAdvanced) {
    for (let i = prev.revealCursor; i < cursor; i += 1) {
      const b = sortedBoxes.at(i);
      if (b) revealedIds.add(b.findingId);
    }
  }

  const nextStatus: DocumentScanStatus = pageCompleted ? "PAGE_DONE" : "SCANNING";
  return {
    state: { ...prev, status: nextStatus, scanY, revealCursor: cursor, revealedIds },
    pointerAdvanced,
    pageCompleted,
  };
}

/** Starts scanning the next page of the current document, or marks the document `DOC_DONE`. */
export function advanceToNextPageOrFinish(params: {
  prev: ScanRevealState;
  requestId: number;
  nextPageHeight: number;
  nowMs: number;
}): ScanRevealState {
  const { prev, requestId, nextPageHeight, nowMs } = params;
  if (requestId !== prev.requestId) return prev;

  if (prev.currentPage >= prev.totalPages) {
    const { revealedIds, nextCursor } = computeRevealedIds({
      sortedBoxes: prev.sortedBoxes,
      currentPage: prev.totalPages,
      scanY: prev.canvasHeight,
      status: "DOC_DONE",
    });
    return {
      ...prev,
      status: "DOC_DONE",
      revealCursor: nextCursor,
      revealedIds,
    };
  }

  const nextPage = prev.currentPage + 1;
  const { revealedIds, nextCursor } = computeRevealedIds({
    sortedBoxes: prev.sortedBoxes,
    currentPage: nextPage,
    scanY: 0,
    status: "SCANNING",
  });
  return {
    ...prev,
    status: "SCANNING",
    currentPage: nextPage,
    canvasHeight: nextPageHeight,
    scanY: 0,
    pageStartTimestampMs: nowMs,
    pageDurationMs: computePageScanDurationMs(nextPageHeight),
    revealCursor: nextCursor,
    revealedIds,
  };
}

/** Recomputes revealed boxes monotonically when box coordinates update on viewport resize. */
export function updateBoxesAfterResize(params: {
  prev: ScanRevealState;
  nextCanvasHeight: number;
  nextBoxes: ReadonlyArray<ScanRevealBox>;
}): ScanRevealState {
  const { prev, nextCanvasHeight, nextBoxes } = params;
  const sortedBoxes = sortRevealBoxes(nextBoxes);
  const scanY = remapScanYOnResize(prev.scanY, prev.canvasHeight, nextCanvasHeight);
  const { revealedIds, nextCursor } = computeRevealedIds({
    sortedBoxes,
    currentPage: prev.currentPage,
    scanY,
    status: prev.status,
  });
  return {
    ...prev,
    canvasHeight: nextCanvasHeight,
    scanY,
    sortedBoxes,
    revealCursor: nextCursor,
    revealedIds,
  };
}

/** Marks the entire 5-document dossier inspection `ALL_DONE` for interactive evidence review. */
export function markAllDocumentsDone(prev: ScanRevealState): ScanRevealState {
  const { revealedIds, nextCursor } = computeRevealedIds({
    sortedBoxes: prev.sortedBoxes,
    currentPage: prev.totalPages,
    scanY: prev.canvasHeight,
    status: "ALL_DONE",
  });
  return {
    ...prev,
    status: "ALL_DONE",
    revealCursor: nextCursor,
    revealedIds,
  };
}

/** Lockstep visibility rule for a reasoning row tied to `rowFindingIds`. */
export function isFeedRowRevealed(params: {
  docIndex: number;
  activeDocIndex: number;
  status: DocumentScanStatus;
  rowFindingIds: ReadonlyArray<string>;
  locatedFindingIds: ReadonlySet<string>;
  revealedIds: ReadonlySet<string>;
}): boolean {
  const { docIndex, activeDocIndex, status, rowFindingIds, locatedFindingIds, revealedIds } = params;
  if (status === "ALL_DONE" || docIndex < activeDocIndex) return true;
  if (docIndex > activeDocIndex) return false;
  if (status === "DOC_DONE") return true;
  const primaryId = rowFindingIds.at(0);
  if (!primaryId || !locatedFindingIds.has(primaryId)) return false;
  return revealedIds.has(primaryId);
}
