"use client";

import { useMemo, useRef } from "react";
import type { EvidenceFocusRequest } from "@/components/audit/EvidenceConfidenceSection";
import { InspectionFeedPanel } from "@/components/audit/InspectionFeedPanel";
import {
  InspectorHeaderBar,
  InspectorSlotChips,
  buildFocusQueries,
  computeFallbackTag,
  computeInspectorFocusModel,
  computeLaserTopPct,
  resolveInspectorDisplayMeta,
  useInspectFocusReporter,
  useInspectorAutoScroll,
  useInspectorPhaseTimeline,
} from "@/components/audit/InspectorHelpers";
import { InspectorDocumentViewport } from "@/components/audit/InspectorDocumentViewport";
import { usePdfDocumentPreview } from "@/hooks/usePdfDocumentPreview";
import { LIVE_INSPECTION_TOTAL_MS, type InspectionDocInput } from "@/lib/guidance/doc-highlight-queries";
import { buildDocReasoningRows } from "@/lib/guidance/doc-reasoning-rows";
import type { AuditRunResult } from "@/types/audit";

function isImageDocumentFile(file: File | null): boolean {
  if (!file) return false;
  return file.type.startsWith("image/") || /\.(png|jpe?g)$/i.test(file.name);
}

/**
 * Split-screen PDF inspection theater firing only discrete phase checkpoints
 * while delegating continuous clock ticks to {@link LiveElapsedClock} to avoid re-render churn.
 */
export function LiveDocumentInspector({
  docs,
  auditResult,
  sessionKey,
  isRunning,
  onCloseReplay,
  inspectFocus,
  onInspectFocusResult,
}: {
  docs: InspectionDocInput[];
  auditResult: AuditRunResult | null;
  sessionKey: number;
  isRunning: boolean;
  onCloseReplay?: () => void;
  inspectFocus?: EvidenceFocusRequest | null;
  onInspectFocusResult?: (fieldKey: string, located: boolean) => void;
}) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const highlightBoxRef = useRef<HTMLDivElement | null>(null);
  const fallbackFocusRef = useRef<HTMLDivElement | null>(null);

  const timeline = useInspectorPhaseTimeline(sessionKey, isRunning, Math.max(1, docs.length));
  const { activeDocIndex, subPhase, isFinished, activeDoc } = computeInspectorFocusModel(
    docs,
    timeline,
    inspectFocus
  );
  const activeFile = activeDoc?.file ?? null;
  const isImageFile = isImageDocumentFile(activeFile);
  const focusQueries = useMemo(() => buildFocusQueries(inspectFocus), [inspectFocus]);

  const preview = usePdfDocumentPreview({
    activeFile,
    activeSlotKey: activeDoc?.slotKey ?? null,
    isImageFile,
    auditResult,
    focusQueries,
    focusPage: inspectFocus?.page ?? null,
    viewportRef,
    canvasRef,
  });

  useInspectFocusReporter({
    inspectFocus,
    extractedPagesReady: preview.extractedPagesReady,
    located: Boolean(preview.locatedHighlight),
    onInspectFocusResult,
  });

  useInspectorAutoScroll({
    isRunning: isRunning || Boolean(inspectFocus),
    subPhase,
    activeDocIndex,
    locatedHighlight: preview.locatedHighlight,
    isCurrentPdfReady: preview.isCurrentPdfReady,
    viewportRef,
    highlightBoxRef,
    fallbackFocusRef,
  });

  const reasoningSteps = useMemo(() => buildDocReasoningRows(docs, auditResult), [docs, auditResult]);
  const highlightBox = preview.locatedHighlight;
  const meta = resolveInspectorDisplayMeta({
    activeDoc,
    subPhase,
    inspectFocus,
    highlightBox,
    isImageFile,
    renderingPage: preview.renderingPage,
  });
  const laserTopPct = computeLaserTopPct(subPhase, highlightBox?.topPct);
  const fallbackTag = computeFallbackTag(activeDoc, auditResult, highlightBox);

  return (
    <section
      aria-label="Live Agent Document Inspection Theater"
      className="w-full bg-surface-elevated border border-outline rounded-xl overflow-hidden shadow-md"
    >
      <InspectorHeaderBar
        isRunning={isRunning}
        slotIdxLabel={meta.slotIdxLabel}
        subPhaseLabel={meta.subPhaseLabel}
        sessionKey={sessionKey}
        onCloseReplay={onCloseReplay}
        closeLabel={meta.closeLabel}
      />

      <div className="grid grid-cols-1 lg:grid-cols-[3fr_2fr] min-h-[70vh] lg:h-[75vh] divide-y lg:divide-y-0 lg:divide-x divide-outline">
        <div className="flex flex-col min-h-[460px] lg:min-h-0 bg-surface/65 p-4 gap-3 overflow-hidden">
          <div className="flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-surface-elevated border border-outline text-on-terracotta-soft shrink-0">
                DOC {meta.slotIdxLabel}
              </span>
              <span className="font-mono text-mono-sm text-on-surface truncate">{meta.fileLabel}</span>
              {meta.pageBadge && (
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-surface border border-outline text-on-surface-variant shrink-0">
                  {meta.pageBadge}
                </span>
              )}
            </div>
            <span className="font-mono text-[10px] uppercase tracking-wider text-on-surface-variant shrink-0">
              {meta.viewportBadge}
            </span>
          </div>

          <InspectorDocumentViewport
            viewportRef={viewportRef}
            canvasRef={canvasRef}
            highlightBoxRef={highlightBoxRef}
            fallbackFocusRef={fallbackFocusRef}
            activeDoc={activeDoc}
            isImageFile={isImageFile}
            imagePreviewUrl={preview.imagePreviewUrl}
            isCurrentPdfReady={preview.isCurrentPdfReady}
            renderingPage={preview.renderingPage}
            pdfRenderError={preview.pdfRenderError}
            locatedHighlight={highlightBox}
            fallbackTag={fallbackTag}
            subPhase={subPhase}
            isRunning={isRunning}
            laserTopPct={laserTopPct}
          />

          <InspectorSlotChips
            docs={docs}
            activeDocIndex={activeDocIndex}
            isFinished={isFinished}
            hasAudit={Boolean(auditResult)}
          />
        </div>

        <InspectionFeedPanel
          reasoningSteps={reasoningSteps}
          auditResult={auditResult}
          activeDocIndex={activeDocIndex}
          subPhase={subPhase}
          sessionKey={sessionKey}
          totalMs={LIVE_INSPECTION_TOTAL_MS}
          isRunning={isRunning}
          isFinished={isFinished}
        />
      </div>
    </section>
  );
}
