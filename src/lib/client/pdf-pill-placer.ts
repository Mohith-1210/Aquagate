/**
 * Pure collision-free pill placement algorithm for PDF evidence overlays.
 * Ensures tooltips never obscure source text rectangles or clip outside canvas bounds.
 */

/** Minimal canvas rectangle needed for pill placement collision checks. */
export interface CanvasRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Anchor box representing a revealed PDF evidence highlight in CSS canvas pixels. */
export interface PillAnchorBox extends CanvasRect {
  id: string;
}

/** Intrinsic width and height of an annotation pill in CSS pixels. */
export interface PillDimensions {
  width: number;
  height: number;
}

/** Size lookup accepting either a `Map` or plain dictionary keyed by box ID. */
export type PillSizeLookup = ReadonlyMap<string, PillDimensions> | Readonly<Record<string, PillDimensions>>;

/** Computed placement for one evidence pill or collapsed marker fallback. */
export interface PlacedPill extends CanvasRect {
  id: string;
  placement: "above" | "below";
  collapsed: boolean;
  markerNumber: number;
}

const CANVAS_MARGIN_PX = 8;
const BOX_GAP_PX = 4;
const SHIFT_STEP_PX = 4;
const MAX_SHIFT_ATTEMPTS = 3;
const DEFAULT_PILL_SIZE: PillDimensions = { width: 220, height: 32 };

function clampValue(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

function rectsOverlap(a: CanvasRect, b: CanvasRect): boolean {
  return (
    a.left < b.left + b.width &&
    a.left + a.width > b.left &&
    a.top < b.top + b.height &&
    a.top + a.height > b.top
  );
}

function lookupPillDimensions(sizes: PillSizeLookup, id: string): PillDimensions {
  if (sizes instanceof Map) {
    return sizes.get(id) ?? DEFAULT_PILL_SIZE;
  }
  const match = Object.entries(sizes as Record<string, PillDimensions | undefined>).find(
    ([key]) => key === id
  );
  return match?.[1] ?? DEFAULT_PILL_SIZE;
}

function isInsideCanvas(rect: CanvasRect, canvas: PillDimensions): boolean {
  if (rect.left < CANVAS_MARGIN_PX - 0.5 || rect.top < CANVAS_MARGIN_PX - 0.5) return false;
  if (rect.left + rect.width > canvas.width - CANVAS_MARGIN_PX + 0.5) return false;
  return rect.top + rect.height <= canvas.height - CANVAS_MARGIN_PX + 0.5;
}

function hasCollision(candidate: CanvasRect, obstacles: ReadonlyArray<CanvasRect>): boolean {
  return obstacles.some((obs) => rectsOverlap(candidate, obs));
}

function buildSideCandidates(params: {
  box: PillAnchorBox;
  pillW: number;
  pillH: number;
  left: number;
  side: "above" | "below";
}): Array<{ rect: CanvasRect; placement: "above" | "below" }> {
  const { box, pillW, pillH, left, side } = params;
  const baseTop = side === "above" ? box.top - BOX_GAP_PX - pillH : box.top + box.height + BOX_GAP_PX;
  const direction = side === "above" ? -1 : 1;
  const out: Array<{ rect: CanvasRect; placement: "above" | "below" }> = [
    { rect: { left, top: baseTop, width: pillW, height: pillH }, placement: side },
  ];
  for (let step = 1; step <= MAX_SHIFT_ATTEMPTS; step += 1) {
    out.push({
      rect: { left, top: baseTop + direction * step * SHIFT_STEP_PX, width: pillW, height: pillH },
      placement: side,
    });
  }
  return out;
}

function resolveCandidateList(
  box: PillAnchorBox,
  dims: PillDimensions,
  canvasSize: PillDimensions
): Array<{ rect: CanvasRect; placement: "above" | "below" }> {
  const pillW = Math.min(dims.width, Math.max(48, canvasSize.width - CANVAS_MARGIN_PX * 2));
  const pillH = dims.height;
  const left = clampValue(box.left, CANVAS_MARGIN_PX, canvasSize.width - pillW - CANVAS_MARGIN_PX);
  const aboveFits = box.top - BOX_GAP_PX - pillH >= CANVAS_MARGIN_PX;
  const primary: "above" | "below" = aboveFits ? "above" : "below";
  const opposite: "above" | "below" = primary === "above" ? "below" : "above";
  const primarySet = buildSideCandidates({ box, pillW, pillH, left, side: primary });
  const oppositeSet = buildSideCandidates({ box, pillW, pillH, left, side: opposite });
  const firstPrimary = primarySet[0];
  const firstOpposite = oppositeSet[0];
  const ordered: Array<{ rect: CanvasRect; placement: "above" | "below" }> = [];
  if (firstPrimary) ordered.push(firstPrimary);
  if (firstOpposite) ordered.push(firstOpposite);
  ordered.push(...primarySet.slice(1), ...oppositeSet.slice(1));
  return ordered;
}

function buildCollapsedMarker(
  box: PillAnchorBox,
  canvasSize: PillDimensions,
  markerNumber: number
): PlacedPill {
  const markerSize = 22;
  const left = clampValue(
    box.left + box.width + 4 <= canvasSize.width - markerSize - CANVAS_MARGIN_PX
      ? box.left + box.width + 4
      : box.left,
    CANVAS_MARGIN_PX,
    canvasSize.width - markerSize - CANVAS_MARGIN_PX
  );
  const preferAbove = box.top - markerSize - 2 >= CANVAS_MARGIN_PX;
  const rawTop = preferAbove ? box.top - markerSize - 2 : box.top + box.height + 2;
  const top = clampValue(rawTop, CANVAS_MARGIN_PX, canvasSize.height - markerSize - CANVAS_MARGIN_PX);
  return {
    id: box.id,
    left,
    top,
    width: markerSize,
    height: markerSize,
    placement: preferAbove ? "above" : "below",
    collapsed: true,
    markerNumber,
  };
}

/**
 * Places annotation pills in reveal order above/below their highlight boxes without
 * overlapping any source highlight rectangle, other placed pills, or canvas borders.
 */
export function placePills(
  boxes: ReadonlyArray<PillAnchorBox>,
  pillSizes: PillSizeLookup,
  canvasSize: PillDimensions
): PlacedPill[] {
  const placed: PlacedPill[] = [];
  const occupiedPills: CanvasRect[] = [];
  let markerCounter = 0;

  for (const box of boxes) {
    const dims = lookupPillDimensions(pillSizes, box.id);
    const candidates = resolveCandidateList(box, dims, canvasSize);
    const winner = candidates.find(
      (c) =>
        isInsideCanvas(c.rect, canvasSize) &&
        !hasCollision(c.rect, boxes) &&
        !hasCollision(c.rect, occupiedPills)
    );
    markerCounter += 1;
    if (winner) {
      placed.push({
        id: box.id,
        ...winner.rect,
        placement: winner.placement,
        collapsed: false,
        markerNumber: markerCounter,
      });
      occupiedPills.push(winner.rect);
    } else {
      placed.push(buildCollapsedMarker(box, canvasSize, markerCounter));
    }
  }
  return placed;
}
