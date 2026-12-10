"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { RenderedPageSnapshot } from "@/hooks/usePdfDocumentPreview";
import {
  advanceScanFrame,
  advanceToNextPageOrFinish,
  beginDocumentLoading,
  createInitialScanState,
  markAllDocumentsDone,
  startDocumentScan,
  updateBoxesAfterResize,
  type ScanRevealState,
} from "@/lib/client/scan-reveal";
import type { InspectionDocInput } from "@/lib/guidance/doc-highlight-queries";
import type { AuditRunResult } from "@/types/audit";

const DOC_DONE_PAUSE_MS = 260;

function tryStartLoading(
  cur: ScanRevealState,
  snapshot: RenderedPageSnapshot | null,
  isImageDoc: boolean,
  hasAuditResult: boolean
): ScanRevealState | null {
  if (!hasAuditResult) return null;
  if (!isImageDoc && snapshot?.phase === "error") {
    const next = startDocumentScan({
      prev: cur,
      requestId: cur.requestId,
      totalPages: 1,
      canvasHeight: snapshot.viewportHeight,
      hasTextLayer: false,
      boxes: [],
      nowMs: performance.now(),
    });
    return next === cur ? null : next;
  }
  const scanParams = isImageDoc
    ? { totalPages: 1, canvasHeight: 700, hasTextLayer: false, boxes: [] }
    : snapshot && snapshot.phase === "ready" && snapshot.pageNumber === 1
      ? {
          totalPages: snapshot.numPages,
          canvasHeight: snapshot.viewportHeight,
          hasTextLayer: snapshot.hasTextLayer,
          boxes: snapshot.boxes,
        }
      : null;
  if (!scanParams) return null;
  const next = startDocumentScan({
    prev: cur,
    requestId: cur.requestId,
    ...scanParams,
    nowMs: performance.now(),
  });
  return next === cur ? null : next;
}

function tryAdvancePage(cur: ScanRevealState, snapshot: RenderedPageSnapshot | null): ScanRevealState | null {
  const wantedPage = cur.currentPage + 1;
  if (snapshot?.phase === "error") {
    return {
      ...cur,
      status: "DOC_DONE",
      scanY: cur.canvasHeight,
    };
  }
  if (!snapshot || snapshot.phase !== "ready" || snapshot.pageNumber !== wantedPage) return null;
  return advanceToNextPageOrFinish({
    prev: cur,
    requestId: cur.requestId,
    nextPageHeight: snapshot.viewportHeight,
    nowMs: performance.now(),
  });
}

function tryResizeUpdate(
  cur: ScanRevealState,
  snapshot: RenderedPageSnapshot | null
): ScanRevealState | null {
  if (!snapshot || snapshot.phase !== "ready" || snapshot.pageNumber !== cur.currentPage) return null;
  if (snapshot.viewportHeight === cur.canvasHeight) return null;
  return updateBoxesAfterResize({
    prev: cur,
    nextCanvasHeight: snapshot.viewportHeight,
    nextBoxes: snapshot.boxes,
  });
}

function resolveSnapshotTransition(params: {
  cur: ScanRevealState;
  snapshot: RenderedPageSnapshot | null;
  isImageDoc: boolean;
  hasAuditResult: boolean;
}): ScanRevealState | null {
  const { cur, snapshot, isImageDoc, hasAuditResult } = params;
  if (cur.status === "LOADING") return tryStartLoading(cur, snapshot, isImageDoc, hasAuditResult);
  if (cur.status === "PAGE_DONE" && cur.currentPage < cur.totalPages) return tryAdvancePage(cur, snapshot);
  if (cur.status === "SCANNING" || cur.status === "PAGE_DONE") return tryResizeUpdate(cur, snapshot);
  return null;
}

function readReducedMotionPreference(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Coordinates rAF beam sweeps and monotonic box/row reveals across up to 5 dossier documents. */
export function useEvidenceScan(params: {
  docs: InspectionDocInput[];
  sessionKey: number;
  isRunning: boolean;
  auditResult: AuditRunResult | null;
  activeDocOverride?: number | null;
  pageOverride?: number | null;
  beamRef: RefObject<HTMLDivElement | null>;
  onAllDone?: () => void;
}) {
  const { docs, sessionKey, isRunning, auditResult, activeDocOverride, pageOverride, beamRef, onAllDone } =
    params;

  const [reducedMotion, setReducedMotion] = useState<boolean>(readReducedMotionPreference);
  const [scanState, setScanState] = useState<ScanRevealState>(() =>
    createInitialScanState(sessionKey, readReducedMotionPreference())
  );
  const stateRef = useRef<ScanRevealState>(scanState);
  const requestCounterRef = useRef(0);
  const onAllDoneRef = useRef(onAllDone);
  const auditResultRef = useRef(auditResult);

  useEffect(() => {
    onAllDoneRef.current = onAllDone;
  }, [onAllDone]);

  useEffect(() => {
    auditResultRef.current = auditResult;
  }, [auditResult]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const listener = () => setReducedMotion(mq.matches);
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, []);

  useEffect(() => {
    stateRef.current = scanState;
  }, [scanState]);

  useEffect(() => {
    if (!isRunning || docs.length === 0) {
      const done = markAllDocumentsDone(stateRef.current);
      stateRef.current = done;
      const tid = window.setTimeout(() => setScanState(done), 0);
      return () => window.clearTimeout(tid);
    }

    const reqId = ++requestCounterRef.current;
    const next = beginDocumentLoading({
      prev: createInitialScanState(sessionKey, reducedMotion),
      docIndex: 0,
      requestId: reqId,
      reducedMotion,
    });
    stateRef.current = next;
    const tid = window.setTimeout(() => setScanState(stateRef.current), 0);
    return () => window.clearTimeout(tid);
  }, [sessionKey, isRunning, docs.length, reducedMotion]);

  const notifySnapshotReady = useCallback(
    (snapshot: RenderedPageSnapshot | null, isImageDoc: boolean) => {
      if (!isRunning || (activeDocOverride !== null && activeDocOverride !== undefined)) return;
      const expectedFile = docs.at(stateRef.current.docIndex)?.file;
      if (!isImageDoc && snapshot && expectedFile && snapshot.file !== expectedFile) return;
      const next = resolveSnapshotTransition({
        cur: stateRef.current,
        snapshot,
        isImageDoc,
        hasAuditResult: Boolean(auditResultRef.current),
      });
      if (next) {
        stateRef.current = next;
        setScanState(next);
      }
    },
    [isRunning, activeDocOverride, docs]
  );

  useEffect(() => {
    if (!isRunning || scanState.status !== "SCANNING") return;
    let rafId = 0;

    const tick = () => {
      const {
        state: next,
        pointerAdvanced,
        pageCompleted,
      } = advanceScanFrame(stateRef.current, performance.now());
      stateRef.current = next;
      if (beamRef.current) {
        beamRef.current.style.transform = `translateY(${next.scanY.toFixed(1)}px)`;
      }
      if (pointerAdvanced || pageCompleted) {
        setScanState(next);
      }
      if (!pageCompleted && next.status === "SCANNING") {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    if (beamRef.current) {
      beamRef.current.style.transform = `translateY(${stateRef.current.scanY.toFixed(1)}px)`;
    }
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isRunning, scanState.status, scanState.currentPage, scanState.docIndex, beamRef]);

  useEffect(() => {
    if (!isRunning || scanState.status !== "PAGE_DONE") return;
    if (scanState.currentPage < scanState.totalPages) return;
    const finished = advanceToNextPageOrFinish({
      prev: stateRef.current,
      requestId: stateRef.current.requestId,
      nextPageHeight: stateRef.current.canvasHeight,
      nowMs: performance.now(),
    });
    stateRef.current = finished;
    const tid = window.setTimeout(() => setScanState(finished), 0);
    return () => window.clearTimeout(tid);
  }, [isRunning, scanState.status, scanState.currentPage, scanState.totalPages]);

  useEffect(() => {
    if (!isRunning || scanState.status !== "DOC_DONE") return;
    const timer = window.setTimeout(() => {
      const cur = stateRef.current;
      if (cur.docIndex + 1 < docs.length) {
        const nextReq = ++requestCounterRef.current;
        const nextDoc = beginDocumentLoading({
          prev: cur,
          docIndex: cur.docIndex + 1,
          requestId: nextReq,
          reducedMotion,
        });
        stateRef.current = nextDoc;
        setScanState(nextDoc);
      } else {
        const done = markAllDocumentsDone(cur);
        stateRef.current = done;
        setScanState(done);
        onAllDoneRef.current?.();
      }
    }, DOC_DONE_PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [isRunning, scanState.status, scanState.docIndex, docs.length, reducedMotion]);

  const effectiveDocIndex =
    typeof activeDocOverride === "number" && activeDocOverride >= 0
      ? Math.min(activeDocOverride, Math.max(0, docs.length - 1))
      : scanState.docIndex;
  const targetPageNumber =
    typeof pageOverride === "number" && pageOverride >= 1
      ? pageOverride
      : scanState.status === "PAGE_DONE" && scanState.currentPage < scanState.totalPages
        ? scanState.currentPage + 1
        : scanState.currentPage;

  return {
    scanState,
    effectiveDocIndex,
    targetPageNumber,
    reducedMotion,
    notifySnapshotReady,
  };
}
