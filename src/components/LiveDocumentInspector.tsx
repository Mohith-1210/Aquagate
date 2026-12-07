"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { InspectionFeedPanel } from "@/components/audit/InspectionFeedPanel";
import { InspectorDocumentViewport } from "@/components/audit/InspectorDocumentViewport";
import { LiveElapsedClock } from "@/components/audit/LiveElapsedClock";
import { usePdfDocumentPreview } from "@/hooks/usePdfDocumentPreview";
import {
  LIVE_INSPECTION_TOTAL_MS,
  buildCandidateQueriesForDoc,
  type InspectionDocInput,
} from "@/lib/guidance/doc-highlight-queries";
import { buildDocReasoningRows } from "@/lib/guidance/doc-reasoning-rows";
import type { LocatedHighlightBox } from "@/lib/extraction/pdf-text-locator";
import type { AuditRunResult } from "@/types/audit";

const MS_PER_DOCUMENT = LIVE_INSPECTION_TOTAL_MS / 5;

interface PhaseState {
  activeDocIndex: number;
  subPhase: "reading" | "locating" | "highlighting";
  isFinished: boolean;
}

const SUBPHASE_LABEL_MAP = new Map<PhaseState["subPhase"], string>([
  ["reading", "Reading PDF"],
  ["locating", "Auto-Scrolling & Locating"],
  ["highlighting", "Highlighting & Checking Rules"],
]);

function useInspectorPhaseTimeline(sessionKey: number, isRunning: boolean, docCount: number): PhaseState {
  const [phase, setPhase] = useState<PhaseState>({
    activeDocIndex: isRunning ? 0 : docCount - 1,
    subPhase: isRunning ? "reading" : "highlighting",
    isFinished: !isRunning,
  });

  useEffect(() => {
    const timers: number[] = [];
    if (!isRunning) {
      timers.push(
        window.setTimeout(
          () => setPhase({ activeDocIndex: docCount - 1, subPhase: "highlighting", isFinished: true }),
          0
        )
      );
      return () => timers.forEach((t) => window.clearTimeout(t));
    }
    timers.push(
      window.setTimeout(() => setPhase({ activeDocIndex: 0, subPhase: "reading", isFinished: false }), 0)
    );
    for (let idx = 0; idx < docCount; idx++) {
      const baseMs = idx * MS_PER_DOCUMENT;
      if (idx > 0) {
        timers.push(
          window.setTimeout(
            () => setPhase({ activeDocIndex: idx, subPhase: "reading", isFinished: false }),
            Math.round(baseMs)
          )
        );
      }
      timers.push(
        window.setTimeout(
          () => setPhase({ activeDocIndex: idx, subPhase: "locating", isFinished: false }),
          Math.round(baseMs + MS_PER_DOCUMENT * 0.3)
        )
      );
      timers.push(
        window.setTimeout(
          () => setPhase({ activeDocIndex: idx, subPhase: "highlighting", isFinished: false }),
          Math.round(baseMs + MS_PER_DOCUMENT * 0.62)
        )
      );
    }
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [sessionKey, isRunning, docCount]);

  return phase;
}

function getViewportChipStyle(isCurrent: boolean, isVisited: boolean, hasAudit: boolean): string {
  if (isCurrent) return "bg-terracotta-soft border-terracotta text-on-terracotta-soft font-semibold";
  return isVisited && hasAudit
    ? "bg-sage-soft border-sage/60 text-on-sage-soft"
    : "bg-surface-elevated border-outline text-on-surface-variant";
}

function resolveViewportBadgeText(
  isImageFile: boolean,
  renderingPage: boolean,
  locatedHighlight: LocatedHighlightBox | null
): string {
  if (isImageFile) return "Full-Res Scan";
  if (renderingPage) return "Rendering High-DPI PDF…";
  return locatedHighlight ? "PDF Coords Locked" : "PDF High-DPI Canvas";
}

function useInspectorAutoScroll(params: {
  isRunning: boolean;
  subPhase: PhaseState["subPhase"];
  activeDocIndex: number;
  locatedHighlight: LocatedHighlightBox | null;
  isCurrentPdfReady: boolean;
  viewportRef: React.RefObject<HTMLDivElement | null>;
  highlightBoxRef: React.RefObject<HTMLDivElement | null>;
  fallbackFocusRef: React.RefObject<HTMLDivElement | null>;
}) {
  const {
    isRunning,
    subPhase,
    activeDocIndex,
    locatedHighlight,
    isCurrentPdfReady,
    viewportRef,
    highlightBoxRef,
    fallbackFocusRef,
  } = params;
  const lastScrolledKeyRef = useRef<string | null>(null);
  const lastResetDocIdxRef = useRef<number>(-1);

  useEffect(() => {
    if (lastResetDocIdxRef.current !== activeDocIndex) {
      lastResetDocIdxRef.current = activeDocIndex;
      lastScrolledKeyRef.current = null;
      viewportRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [activeDocIndex, viewportRef]);

  useEffect(() => {
    if (!isRunning || (subPhase !== "locating" && subPhase !== "highlighting")) return;
    const boxKey =
      locatedHighlight && isCurrentPdfReady && highlightBoxRef.current
        ? `${activeDocIndex}:box:${locatedHighlight.pageNumber}:${locatedHighlight.matchedText}`
        : null;
    const target = boxKey ? highlightBoxRef.current : !locatedHighlight ? fallbackFocusRef.current : null;
    const key = boxKey ?? (target ? `${activeDocIndex}:fallback:${subPhase}` : null);
    if (target && key && lastScrolledKeyRef.current !== key) {
      lastScrolledKeyRef.current = key;
      target.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
    }
  }, [
    isRunning,
    subPhase,
    locatedHighlight,
    isCurrentPdfReady,
    activeDocIndex,
    highlightBoxRef,
    fallbackFocusRef,
  ]);
}

function isImageDocumentFile(file: File | null): boolean {
  if (!file) return false;
  return file.type.startsWith("image/") || /\.(png|jpe?g)$/i.test(file.name);
}

function InspectorHeaderBar({
  isRunning,
  slotIdxLabel,
  subPhaseLabel,
  sessionKey,
  onCloseReplay,
}: {
  isRunning: boolean;
  slotIdxLabel: string;
  subPhaseLabel: string;
  sessionKey: number;
  onCloseReplay?: () => void;
}) {
  return (
    <div className="px-4 sm:px-6 py-3 bg-espresso text-on-espresso flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2.5 min-w-0">
        <span
          className={`w-2.5 h-2.5 rounded-full shrink-0 ${isRunning ? "bg-terracotta animate-pulse" : "bg-sage"}`}
          aria-hidden="true"
        />
        <span className="font-label text-label-lg truncate">Live Agent PDF Inspection Theater</span>
        <span className="font-mono text-[11px] px-2.5 py-0.5 rounded-full bg-espresso-hover text-espresso-muted tabular-nums">
          DOC {slotIdxLabel} / 05 · {subPhaseLabel}
        </span>
      </div>
      <div className="flex items-center gap-3 shrink-0">
        <LiveElapsedClock
          sessionKey={sessionKey}
          isRunning={isRunning}
          totalMs={LIVE_INSPECTION_TOTAL_MS}
          className="font-mono text-mono-sm px-2.5 py-0.5 rounded-full bg-espresso-hover text-on-espresso tabular-nums"
        />
        {onCloseReplay && !isRunning && (
          <button
            type="button"
            onClick={onCloseReplay}
            className="px-3 py-1 rounded-full bg-terracotta text-on-terracotta font-label text-label-sm hover:opacity-90 cursor-pointer"
          >
            Collapse Replay
          </button>
        )}
      </div>
    </div>
  );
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
}: {
  docs: InspectionDocInput[];
  auditResult: AuditRunResult | null;
  sessionKey: number;
  isRunning: boolean;
  onCloseReplay?: () => void;
}) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const highlightBoxRef = useRef<HTMLDivElement | null>(null);
  const fallbackFocusRef = useRef<HTMLDivElement | null>(null);

  const docCount = Math.max(1, docs.length);
  const { activeDocIndex, subPhase, isFinished } = useInspectorPhaseTimeline(sessionKey, isRunning, docCount);
  const activeDoc = docs.at(activeDocIndex) ?? docs[0];
  const activeFile = activeDoc?.file ?? null;
  const isImageFile = isImageDocumentFile(activeFile);

  const preview = usePdfDocumentPreview({
    activeFile,
    activeSlotKey: activeDoc?.slotKey ?? null,
    isImageFile,
    auditResult,
    viewportRef,
    canvasRef,
  });

  useInspectorAutoScroll({
    isRunning,
    subPhase,
    activeDocIndex,
    locatedHighlight: preview.locatedHighlight,
    isCurrentPdfReady: preview.isCurrentPdfReady,
    viewportRef,
    highlightBoxRef,
    fallbackFocusRef,
  });

  const laserTopPct = useMemo(() => {
    const targetTop = preview.locatedHighlight?.topPct ?? 46;
    return subPhase === "reading"
      ? Math.round(Math.min(48, Math.max(24, targetTop * 0.65)))
      : Math.round(targetTop);
  }, [subPhase, preview.locatedHighlight?.topPct]);

  const fallbackTag = useMemo(() => {
    if (!activeDoc || !auditResult || preview.locatedHighlight) return null;
    const first = buildCandidateQueriesForDoc(activeDoc.slotKey, auditResult)[0];
    return first ? { label: first.tagLabel, tone: first.tone } : null;
  }, [activeDoc, auditResult, preview.locatedHighlight]);

  const reasoningSteps = useMemo(() => buildDocReasoningRows(docs, auditResult), [docs, auditResult]);
  const slotIdxLabel = activeDoc?.slotIndex ?? "01";
  const subPhaseLabel = SUBPHASE_LABEL_MAP.get(subPhase) ?? "Inspecting";
  const highlightBox = preview.locatedHighlight;
  const pageBadge =
    highlightBox && highlightBox.numPages > 1
      ? `Page ${highlightBox.pageNumber}/${highlightBox.numPages}`
      : null;

  return (
    <section
      aria-label="Live Agent Document Inspection Theater"
      className="w-full bg-surface-elevated border border-outline rounded-xl overflow-hidden shadow-md"
    >
      <InspectorHeaderBar
        isRunning={isRunning}
        slotIdxLabel={slotIdxLabel}
        subPhaseLabel={subPhaseLabel}
        sessionKey={sessionKey}
        onCloseReplay={onCloseReplay}
      />

      <div className="grid grid-cols-1 lg:grid-cols-[3fr_2fr] min-h-[70vh] lg:h-[75vh] divide-y lg:divide-y-0 lg:divide-x divide-outline">
        <div className="flex flex-col min-h-[460px] lg:min-h-0 bg-surface/65 p-4 gap-3 overflow-hidden">
          <div className="flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-surface-elevated border border-outline text-on-terracotta-soft shrink-0">
                DOC {slotIdxLabel}
              </span>
              <span className="font-mono text-mono-sm text-on-surface truncate">
                {activeFile?.name ?? "Loading document…"}
              </span>
              {pageBadge && (
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-surface border border-outline text-on-surface-variant shrink-0">
                  {pageBadge}
                </span>
              )}
            </div>
            <span className="font-mono text-[10px] uppercase tracking-wider text-on-surface-variant shrink-0">
              {resolveViewportBadgeText(isImageFile, preview.renderingPage, highlightBox)}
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
            locatedHighlight={preview.locatedHighlight}
            fallbackTag={fallbackTag}
            subPhase={subPhase}
            isRunning={isRunning}
            laserTopPct={laserTopPct}
          />

          <div className="grid grid-cols-5 gap-2 shrink-0">
            {docs.map((d, idx) => (
              <div
                key={d.slotKey}
                className={`px-2 py-1.5 rounded text-center font-mono text-[10px] border transition-colors ${getViewportChipStyle(
                  idx === activeDocIndex,
                  idx < activeDocIndex || isFinished,
                  Boolean(auditResult)
                )}`}
              >
                {d.slotIndex} · {d.slotTitle.split(" ")[0]}
              </div>
            ))}
          </div>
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
