"use client";

import { useEffect, useMemo, useRef } from "react";
import type { EvidenceFocusRequest } from "@/components/audit/EvidenceConfidenceSection";
import { InspectionFeedPanel } from "@/components/audit/InspectionFeedPanel";
import { InspectorDocumentViewport } from "@/components/audit/InspectorDocumentViewport";
import {
  InspectorHeaderBar,
  InspectorSlotChips,
  resolveFocusDocIndex,
  resolveInspectorDisplayMeta,
  resolveScanStatusLabel,
  useInspectFocusReporter,
  useInspectorAutoScroll,
} from "@/components/audit/InspectorHelpers";
import { useEvidenceScan } from "@/hooks/useEvidenceScan";
import { usePdfDocumentPreview, type RenderedPageSnapshot } from "@/hooks/usePdfDocumentPreview";
import type { LocatedEvidenceBox } from "@/lib/client/pdf-evidence-resolver";
import type { DocumentScanStatus } from "@/lib/client/scan-reveal";
import { LIVE_INSPECTION_TOTAL_MS, type InspectionDocInput } from "@/lib/guidance/doc-highlight-queries";
import { buildDocReasoningRows } from "@/lib/guidance/doc-reasoning-rows";
import type { AuditRunResult } from "@/types/audit";

function findLatestRevealedBoxId(
  pageBoxes: ReadonlyArray<LocatedEvidenceBox>,
  revealedIds: ReadonlySet<string>
): string | null {
  for (let i = pageBoxes.length - 1; i >= 0; i -= 1) {
    const box = pageBoxes.at(i);
    if (box && revealedIds.has(box.findingId)) return box.id;
  }
  return null;
}

function extractSnapshotMetrics(snapshot: RenderedPageSnapshot | null, scanTotalPages: number) {
  if (!snapshot) {
    return {
      allDocBoxes: [] as ReadonlyArray<LocatedEvidenceBox>,
      numPages: 0,
      viewportWidth: 0,
      viewportHeight: 0,
      totalPages: scanTotalPages,
    };
  }
  return {
    allDocBoxes: snapshot.boxes,
    numPages: snapshot.numPages,
    viewportWidth: snapshot.viewportWidth,
    viewportHeight: snapshot.viewportHeight,
    totalPages: snapshot.numPages,
  };
}

function computeInspectorDisplayState(params: {
  isRunning: boolean;
  inspectFocus: EvidenceFocusRequest | null | undefined;
  scanStatus: DocumentScanStatus;
  targetPage: number;
  snapshot: RenderedPageSnapshot | null;
  scanStateTotalPages: number;
  scanRevealedIds: ReadonlySet<string>;
}) {
  const { isRunning, inspectFocus, scanStatus, targetPage, snapshot, scanStateTotalPages, scanRevealedIds } =
    params;
  const metrics = extractSnapshotMetrics(snapshot, scanStateTotalPages);
  const pageBoxes = metrics.allDocBoxes.filter((b) => b.pageNumber === targetPage);
  const locatedFindingIds = new Set(metrics.allDocBoxes.map((b) => b.findingId));
  const isFinished = !isRunning || scanStatus === "ALL_DONE" || Boolean(inspectFocus);
  const revealedIds = isFinished || scanStatus === "DOC_DONE" ? locatedFindingIds : scanRevealedIds;
  const latestRevealedId = findLatestRevealedBoxId(pageBoxes, revealedIds);
  const effectiveStatus: DocumentScanStatus = isFinished ? "ALL_DONE" : scanStatus;
  const statusLabel = resolveScanStatusLabel({
    status: effectiveStatus,
    currentPage: targetPage,
    totalPages: metrics.totalPages,
    boxCount: metrics.allDocBoxes.length,
  });

  return {
    allDocBoxes: metrics.allDocBoxes,
    pageBoxes,
    locatedFindingIds,
    revealedIds,
    latestRevealedId,
    isFinished,
    effectiveStatus,
    statusLabel,
    numPages: metrics.numPages,
    viewportWidth: metrics.viewportWidth,
    viewportHeight: metrics.viewportHeight,
    closeLabel: inspectFocus ? "Close Evidence Inspector" : undefined,
  };
}

/**
 * Live 60/40 Inspection Theater rendering uploaded PDFs with coordinate-accurate
 * `pdfjs-dist` highlights locked strictly behind a linear rAF scan beam.
 */
export function LiveDocumentInspector({
  docs,
  auditResult,
  sessionKey,
  isRunning,
  inspectFocus,
  onInspectFocusResult,
  onScanComplete,
  onCloseReplay,
}: {
  docs: InspectionDocInput[];
  auditResult: AuditRunResult | null;
  sessionKey: number;
  isRunning: boolean;
  inspectFocus?: EvidenceFocusRequest | null;
  onInspectFocusResult?: (fieldKey: string, located: boolean) => void;
  onScanComplete?: () => void;
  onCloseReplay?: () => void;
}) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const beamRef = useRef<HTMLDivElement | null>(null);
  const boxElementRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const focusDocOverride = useMemo(() => resolveFocusDocIndex(docs, inspectFocus), [docs, inspectFocus]);

  const scan = useEvidenceScan({
    docs,
    sessionKey,
    isRunning,
    auditResult,
    activeDocOverride: focusDocOverride,
    pageOverride: inspectFocus?.page,
    beamRef,
    onAllDone: onScanComplete,
  });

  const activeDoc = docs.at(scan.effectiveDocIndex) ?? docs[0];
  const { isImageFile, displayName, slotIdxLabel } = resolveInspectorDisplayMeta(activeDoc);

  const preview = usePdfDocumentPreview({
    activeFile: activeDoc?.file ?? null,
    activeSlotKey: activeDoc?.slotKey ?? null,
    isImageFile,
    targetPageNumber: scan.targetPageNumber,
    auditResult,
    sessionKey,
    viewportRef,
    canvasRef,
  });

  const { notifySnapshotReady } = scan;
  useEffect(() => {
    notifySnapshotReady(preview.snapshot, isImageFile);
  }, [notifySnapshotReady, preview.snapshot, isImageFile, auditResult, scan.scanState.docIndex]);

  const display = useMemo(
    () =>
      computeInspectorDisplayState({
        isRunning,
        inspectFocus,
        scanStatus: scan.scanState.status,
        targetPage: scan.targetPageNumber,
        snapshot: preview.snapshot,
        scanStateTotalPages: scan.scanState.totalPages,
        scanRevealedIds: scan.scanState.revealedIds,
      }),
    [
      isRunning,
      inspectFocus,
      scan.scanState.status,
      scan.targetPageNumber,
      preview.snapshot,
      scan.scanState.totalPages,
      scan.scanState.revealedIds,
    ]
  );

  useInspectorAutoScroll({
    isRunning: isRunning && !inspectFocus,
    activeDocIndex: scan.effectiveDocIndex,
    latestRevealedId: display.latestRevealedId,
    viewportRef,
    boxElementRefs,
  });

  useInspectFocusReporter({
    inspectFocus,
    isPageReady: preview.isCurrentPdfReady,
    boxes: display.allDocBoxes,
    onInspectFocusResult,
  });

  const reasoningSteps = useMemo(() => buildDocReasoningRows(docs, auditResult), [docs, auditResult]);

  if (docs.length === 0) return null;

  return (
    <section
      aria-label="Live Agent Document Inspection Theater"
      className="rounded-xl border border-outline bg-surface-elevated overflow-hidden shadow-md flex flex-col"
    >
      <InspectorHeaderBar
        slotIdxLabel={slotIdxLabel}
        statusLabel={display.statusLabel}
        sessionKey={sessionKey}
        isRunning={isRunning}
        closeLabel={display.closeLabel}
        onCloseReplay={onCloseReplay}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-0 bg-surface-subtle">
        <div className="lg:col-span-7 p-4 flex flex-col gap-3 border-b lg:border-b-0 lg:border-r border-outline min-w-0">
          <InspectorDocumentViewport
            viewportRef={viewportRef}
            canvasRef={canvasRef}
            beamRef={beamRef}
            boxElementRefs={boxElementRefs}
            activeDoc={activeDoc}
            displayName={displayName}
            isImageFile={isImageFile}
            imagePreviewUrl={preview.imagePreviewUrl}
            isCurrentPdfReady={preview.isCurrentPdfReady}
            renderingPage={preview.renderingPage}
            pdfRenderError={preview.pdfRenderError}
            scanStatus={display.effectiveStatus}
            reducedMotion={scan.reducedMotion}
            currentPage={scan.targetPageNumber}
            numPages={display.numPages}
            viewportWidth={display.viewportWidth}
            viewportHeight={display.viewportHeight}
            pageBoxes={display.pageBoxes}
            revealedIds={display.revealedIds}
          />
          <InspectorSlotChips
            docs={docs}
            activeDocIndex={scan.effectiveDocIndex}
            isFinished={display.isFinished}
            hasAudit={Boolean(auditResult)}
          />
        </div>

        <div className="lg:col-span-5 flex flex-col min-h-0 max-h-[600px]">
          <InspectionFeedPanel
            reasoningSteps={reasoningSteps}
            auditResult={auditResult}
            activeDocIndex={scan.effectiveDocIndex}
            scanStatus={display.effectiveStatus}
            locatedFindingIds={display.locatedFindingIds}
            revealedIds={display.revealedIds}
            sessionKey={sessionKey}
            totalMs={LIVE_INSPECTION_TOTAL_MS}
            isRunning={isRunning}
            isFinished={display.isFinished}
          />
        </div>
      </div>
    </section>
  );
}
