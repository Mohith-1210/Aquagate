import { describe, expect, it } from "vitest";
import {
  advanceScanFrame,
  advanceToNextPageOrFinish,
  beginDocumentLoading,
  computePageScanDurationMs,
  createInitialScanState,
  isFeedRowRevealed,
  markAllDocumentsDone,
  startDocumentScan,
  updateBoxesAfterResize,
  type ScanRevealBox,
} from "@/lib/client/scan-reveal";

const SAMPLE_BOXES: ScanRevealBox[] = [
  { id: "b-late", findingId: "4:violation:chloramphenicol", pageNumber: 1, revealTop: 320 },
  { id: "b-early-a", findingId: "4:pass:farm-id", pageNumber: 1, revealTop: 120 },
  { id: "b-early-b", findingId: "4:pass:pond-id", pageNumber: 1, revealTop: 120 },
  { id: "b-p2", findingId: "4:violation:epht-issue-date", pageNumber: 2, revealTop: 150 },
];

describe("scan-reveal monotonic beam-synced state machine", () => {
  it("computes linear clamped scan duration between 1400ms and 3600ms", () => {
    expect(computePageScanDurationMs(400)).toBe(1400);
    expect(computePageScanDurationMs(1000)).toBe(2200);
    expect(computePageScanDurationMs(2400)).toBe(3600);
  });

  it("starts at t=0 with zero revealed boxes and reveals monotonically iff scanY >= revealTop (handling ties)", () => {
    const init = createInitialScanState(1, false);
    const loading = beginDocumentLoading({ prev: init, docIndex: 0, requestId: 10, reducedMotion: false });
    expect(loading.revealedIds.size).toBe(0);

    // Fake clock t = 1000ms, canvasHeight = 1000 -> duration = 2200ms
    const scanning = startDocumentScan({
      prev: loading,
      requestId: 10,
      totalPages: 2,
      canvasHeight: 1000,
      hasTextLayer: true,
      boxes: SAMPLE_BOXES,
      nowMs: 1000,
    });
    expect(scanning.status).toBe("SCANNING");
    expect(scanning.revealedIds.size).toBe(0);

    // At t = 1220 (progress = 0.10 -> scanY = 100 < 120): still 0 revealed
    const f1 = advanceScanFrame(scanning, 1220);
    expect(f1.state.scanY).toBeCloseTo(100, 1);
    expect(f1.state.revealedIds.size).toBe(0);
    expect(f1.pointerAdvanced).toBe(false);

    // At t = 1264 (progress = 0.12 -> scanY = 120): BOTH equal-top boxes at revealTop=120 unlock together!
    const f2 = advanceScanFrame(f1.state, 1264);
    expect(f2.state.scanY).toBeCloseTo(120, 1);
    expect(f2.pointerAdvanced).toBe(true);
    expect(f2.state.revealedIds.has("4:pass:farm-id")).toBe(true);
    expect(f2.state.revealedIds.has("4:pass:pond-id")).toBe(true);
    expect(f2.state.revealedIds.has("4:violation:chloramphenicol")).toBe(false);

    // At t = 1704 (progress = 0.32 -> scanY = 320): chloramphenicol unlocks; page 2 remains hidden
    const f3 = advanceScanFrame(f2.state, 1704);
    expect(f3.state.revealedIds.has("4:violation:chloramphenicol")).toBe(true);
    expect(f3.state.revealedIds.has("4:violation:epht-issue-date")).toBe(false);

    // Page 1 completes, advancing to Page 2 keeps all Page 1 boxes revealed
    const p1Done = advanceScanFrame(f3.state, 3200);
    expect(p1Done.pageCompleted).toBe(true);
    expect(p1Done.state.status).toBe("PAGE_DONE");

    const page2 = advanceToNextPageOrFinish({
      prev: p1Done.state,
      requestId: 10,
      nextPageHeight: 1000,
      nowMs: 3250,
    });
    expect(page2.status).toBe("SCANNING");
    expect(page2.currentPage).toBe(2);
    expect(page2.revealedIds.has("4:violation:chloramphenicol")).toBe(true);
    expect(page2.revealedIds.has("4:violation:epht-issue-date")).toBe(false);

    const p2Match = advanceScanFrame(page2, 3600);
    expect(p2Match.state.revealedIds.has("4:violation:epht-issue-date")).toBe(true);
  });

  it("ignores stale request IDs across async callbacks", () => {
    const init = createInitialScanState(1, false);
    const loading = beginDocumentLoading({ prev: init, docIndex: 1, requestId: 42, reducedMotion: false });
    const stale = startDocumentScan({
      prev: loading,
      requestId: 41,
      totalPages: 1,
      canvasHeight: 800,
      hasTextLayer: true,
      boxes: SAMPLE_BOXES,
      nowMs: 500,
    });
    expect(stale).toBe(loading);
    expect(stale.status).toBe("LOADING");
  });

  it("keeps reveal consistency across mid-scan resize and skips straight to DOC_DONE on reduced-motion", () => {
    const init = createInitialScanState(2, false);
    const loading = beginDocumentLoading({ prev: init, docIndex: 0, requestId: 1, reducedMotion: false });
    const scanning = startDocumentScan({
      prev: loading,
      requestId: 1,
      totalPages: 1,
      canvasHeight: 1000,
      hasTextLayer: true,
      boxes: [{ id: "x", findingId: "1:pass:farm", pageNumber: 1, revealTop: 250 }],
      nowMs: 0,
    });
    const halfway = advanceScanFrame(scanning, 1100).state; // progress = 0.5 -> scanY = 500
    const resized = updateBoxesAfterResize({
      prev: halfway,
      nextCanvasHeight: 500,
      nextBoxes: [{ id: "x", findingId: "1:pass:farm", pageNumber: 1, revealTop: 125 }],
    });
    expect(resized.scanY).toBeCloseTo(250, 1);
    expect(resized.revealedIds.has("1:pass:farm")).toBe(true);

    // Reduced-motion path jumps straight to DOC_DONE with all boxes visible
    const rmInit = createInitialScanState(3, true);
    const rmLoad = beginDocumentLoading({ prev: rmInit, docIndex: 0, requestId: 5, reducedMotion: true });
    const rmDone = startDocumentScan({
      prev: rmLoad,
      requestId: 5,
      totalPages: 2,
      canvasHeight: 800,
      hasTextLayer: true,
      boxes: SAMPLE_BOXES,
      nowMs: 0,
    });
    expect(rmDone.status).toBe("DOC_DONE");
    expect(rmDone.revealedIds.size).toBe(4);
  });

  it("gates feed rows strictly until their primary box reveals or document reaches DOC_DONE", () => {
    const located = new Set(["4:violation:chloramphenicol"]);
    expect(
      isFeedRowRevealed({
        docIndex: 3,
        activeDocIndex: 3,
        status: "SCANNING",
        rowFindingIds: ["4:violation:chloramphenicol"],
        locatedFindingIds: located,
        revealedIds: new Set(),
      })
    ).toBe(false);

    expect(
      isFeedRowRevealed({
        docIndex: 3,
        activeDocIndex: 3,
        status: "SCANNING",
        rowFindingIds: ["4:violation:chloramphenicol"],
        locatedFindingIds: located,
        revealedIds: new Set(["4:violation:chloramphenicol"]),
      })
    ).toBe(true);

    // Unmatched rows remain hidden during SCANNING and reveal only at DOC_DONE
    expect(
      isFeedRowRevealed({
        docIndex: 2,
        activeDocIndex: 2,
        status: "SCANNING",
        rowFindingIds: ["3:violation:missing"],
        locatedFindingIds: new Set(),
        revealedIds: new Set(),
      })
    ).toBe(false);
    expect(
      isFeedRowRevealed({
        docIndex: 2,
        activeDocIndex: 2,
        status: "DOC_DONE",
        rowFindingIds: ["3:violation:missing"],
        locatedFindingIds: new Set(),
        revealedIds: new Set(),
      })
    ).toBe(true);

    const finished = markAllDocumentsDone(createInitialScanState(1, false));
    expect(finished.status).toBe("ALL_DONE");
  });
});
