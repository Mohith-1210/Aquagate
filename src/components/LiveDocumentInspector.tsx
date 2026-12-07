"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppIcon } from "@/components/AppIcon";
import { InspectionFeedPanel } from "@/components/audit/InspectionFeedPanel";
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

const HIGHLIGHT_BOX_STYLES: Record<LocatedHighlightBox["tone"], string> = {
  terracotta: "border-terracotta bg-terracotta/18 shadow-[0_0_18px_2px_rgba(217,93,57,0.38)]",
  sage: "border-sage bg-sage/20 shadow-[0_0_18px_2px_rgba(61,115,82,0.34)]",
  ochre: "border-ochre bg-ochre/24 shadow-[0_0_18px_2px_rgba(182,126,34,0.38)]",
  crimson: "border-crimson bg-crimson/22 shadow-[0_0_20px_3px_rgba(182,53,53,0.46)]",
};

const PILL_BADGE_STYLES: Record<LocatedHighlightBox["tone"], string> = {
  terracotta: "bg-espresso border-terracotta text-on-espresso",
  sage: "bg-sage-soft border-sage text-on-sage-soft",
  ochre: "bg-ochre-soft border-ochre text-on-ochre-soft",
  crimson: "bg-crimson-soft border-crimson text-on-crimson-soft",
};

interface PhaseState {
  activeDocIndex: number;
  subPhase: "reading" | "locating" | "highlighting";
  isFinished: boolean;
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
  const lastScrolledKeyRef = useRef<string | null>(null);
  const lastResetDocIdxRef = useRef<number>(-1);

  const docCount = Math.max(1, docs.length);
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

  const { activeDocIndex, subPhase, isFinished } = phase;
  const activeDoc = docs.at(activeDocIndex) ?? docs[0];
  const activeFile = activeDoc?.file ?? null;
  const isImageFile = Boolean(
    activeFile && (activeFile.type.startsWith("image/") || /\.(png|jpe?g)$/i.test(activeFile.name))
  );

  const { locatedHighlight, isCurrentPdfReady, renderingPage, pdfRenderError, imagePreviewUrl } =
    usePdfDocumentPreview({
      activeFile,
      activeSlotKey: activeDoc?.slotKey ?? null,
      isImageFile,
      auditResult,
      viewportRef,
      canvasRef,
    });

  useEffect(() => {
    if (lastResetDocIdxRef.current !== activeDocIndex) {
      lastResetDocIdxRef.current = activeDocIndex;
      lastScrolledKeyRef.current = null;
      viewportRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [activeDocIndex]);

  useEffect(() => {
    if (!isRunning || (subPhase !== "locating" && subPhase !== "highlighting")) return;
    if (locatedHighlight && isCurrentPdfReady && highlightBoxRef.current) {
      const key = `${activeDocIndex}:box:${locatedHighlight.pageNumber}:${locatedHighlight.matchedText}`;
      if (lastScrolledKeyRef.current !== key) {
        lastScrolledKeyRef.current = key;
        highlightBoxRef.current.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
      }
      return;
    }
    if (fallbackFocusRef.current && !locatedHighlight) {
      const key = `${activeDocIndex}:fallback:${subPhase}`;
      if (lastScrolledKeyRef.current !== key) {
        lastScrolledKeyRef.current = key;
        fallbackFocusRef.current.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
      }
    }
  }, [isRunning, subPhase, locatedHighlight, isCurrentPdfReady, activeDocIndex]);

  const laserTopPct = useMemo(() => {
    const targetTop = locatedHighlight?.topPct ?? 46;
    if (subPhase === "reading") return Math.round(Math.min(48, Math.max(24, targetTop * 0.65)));
    return Math.round(targetTop);
  }, [subPhase, locatedHighlight?.topPct]);

  const fallbackTag = useMemo(() => {
    if (!activeDoc || !auditResult || locatedHighlight) return null;
    const first = buildCandidateQueriesForDoc(activeDoc.slotKey, auditResult)[0];
    return first ? { label: first.tagLabel, tone: first.tone } : null;
  }, [activeDoc, auditResult, locatedHighlight]);

  const reasoningSteps = useMemo(() => buildDocReasoningRows(docs, auditResult), [docs, auditResult]);
  const placePillAbove = locatedHighlight ? locatedHighlight.topPct > 62 : false;

  return (
    <section
      aria-label="Live Agent Document Inspection Theater"
      className="w-full bg-surface-elevated border border-outline rounded-xl overflow-hidden shadow-md"
    >
      <div className="px-4 sm:px-6 py-3 bg-espresso text-on-espresso flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${isRunning ? "bg-terracotta animate-pulse" : "bg-sage"}`}
            aria-hidden="true"
          />
          <span className="font-label text-label-lg truncate">Live Agent PDF Inspection Theater</span>
          <span className="font-mono text-[11px] px-2.5 py-0.5 rounded-full bg-espresso-hover text-espresso-muted tabular-nums">
            DOC {activeDoc?.slotIndex ?? "01"} / 05 ·{" "}
            {subPhase === "reading"
              ? "Reading PDF"
              : subPhase === "locating"
                ? "Auto-Scrolling & Locating"
                : "Highlighting & Checking Rules"}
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

      <div className="grid grid-cols-1 lg:grid-cols-[3fr_2fr] min-h-[70vh] lg:h-[75vh] divide-y lg:divide-y-0 lg:divide-x divide-outline">
        <div className="flex flex-col min-h-[460px] lg:min-h-0 bg-surface/65 p-4 gap-3 overflow-hidden">
          <div className="flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-surface-elevated border border-outline text-on-terracotta-soft shrink-0">
                DOC {activeDoc?.slotIndex ?? "01"}
              </span>
              <span className="font-mono text-mono-sm text-on-surface truncate">
                {activeDoc?.file.name ?? "Loading document…"}
              </span>
              {locatedHighlight && locatedHighlight.numPages > 1 && (
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-surface border border-outline text-on-surface-variant shrink-0">
                  Page {locatedHighlight.pageNumber}/{locatedHighlight.numPages}
                </span>
              )}
            </div>
            <span className="font-mono text-[10px] uppercase tracking-wider text-on-surface-variant shrink-0">
              {isImageFile
                ? "Full-Res Scan"
                : renderingPage
                  ? "Rendering High-DPI PDF…"
                  : locatedHighlight
                    ? "PDF Coords Locked"
                    : "PDF High-DPI Canvas"}
            </span>
          </div>

          <div
            ref={viewportRef}
            tabIndex={0}
            role="region"
            aria-label="Inspectable Document Preview Scroll Area"
            className="relative flex-1 min-h-0 rounded-lg border border-outline bg-surface-elevated overflow-y-auto overflow-x-auto p-4 flex justify-center items-start focus-visible:outline-2 focus-visible:outline-terracotta"
          >
            {isImageFile && imagePreviewUrl ? (
              <div className="relative inline-block max-w-full">
                {/* eslint-disable-next-line @next/next/no-img-element -- Client-side blob ObjectURL scan cannot use Next.js Image loader */}
                <img
                  src={imagePreviewUrl}
                  alt={activeDoc?.file.name ?? "Scanned document"}
                  className="max-w-full h-auto rounded border border-outline/60 object-contain"
                />
                {isRunning && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute left-0 right-0 h-1 bg-gradient-to-r from-transparent via-terracotta to-transparent shadow-[0_0_14px_3px_rgba(217,93,57,0.48)] z-20 transition-[top] duration-700 ease-in-out"
                    style={{ top: `${laserTopPct}%` }}
                  />
                )}
                {fallbackTag && (subPhase === "locating" || subPhase === "highlighting") && (
                  <div
                    ref={fallbackFocusRef}
                    style={{ top: "36%" }}
                    className={`absolute left-3 right-3 rounded-md border px-3 py-2 shadow-md z-30 flex items-center gap-2 ${PILL_BADGE_STYLES[fallbackTag.tone]}`}
                  >
                    <AppIcon name="document_scanner" className="w-4 h-4 shrink-0" />
                    <span className="font-mono text-[11px] font-semibold leading-snug">
                      {fallbackTag.label}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="relative inline-block max-w-full">
                <canvas
                  ref={canvasRef}
                  aria-label={`Rendered PDF canvas for ${activeDoc?.file.name ?? "document"}`}
                  className={`max-w-full h-auto rounded shadow-sm border border-outline/60 bg-white ${isCurrentPdfReady ? "block" : "hidden"}`}
                />
                {!isCurrentPdfReady && renderingPage && (
                  <div className="w-[460px] max-w-full h-[560px] rounded border border-dashed border-outline bg-surface/50 flex flex-col items-center justify-center gap-2 text-on-surface-variant">
                    <AppIcon name="progress_activity" className="w-6 h-6 text-terracotta animate-spin" />
                    <span className="font-mono text-[11px]">Rendering PDF at high DPI…</span>
                  </div>
                )}
                {!isCurrentPdfReady && pdfRenderError && (
                  <div className="w-[460px] max-w-full p-6 rounded border border-outline bg-surface/60 text-center font-mono text-[11px] text-on-surface-variant">
                    {pdfRenderError}
                  </div>
                )}
                {isCurrentPdfReady && isRunning && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute left-0 right-0 h-[3px] bg-gradient-to-r from-transparent via-terracotta to-transparent shadow-[0_0_16px_3px_rgba(217,93,57,0.52)] z-20 transition-[top] duration-700 ease-in-out"
                    style={{ top: `${laserTopPct}%` }}
                  />
                )}
                {isCurrentPdfReady &&
                  locatedHighlight &&
                  (subPhase === "locating" || subPhase === "highlighting") && (
                    <div
                      ref={highlightBoxRef}
                      style={{
                        left: `${locatedHighlight.leftPct}%`,
                        top: `${locatedHighlight.topPct}%`,
                        width: `${locatedHighlight.widthPct}%`,
                        height: `${locatedHighlight.heightPct}%`,
                      }}
                      className={`pointer-events-none absolute rounded-sm border-2 z-30 transition-all duration-200 ${HIGHLIGHT_BOX_STYLES[locatedHighlight.tone]} ${subPhase === "highlighting" ? "opacity-100 scale-100" : "opacity-80 scale-[0.99]"}`}
                    >
                      {subPhase === "highlighting" && (
                        <div
                          style={{
                            left: locatedHighlight.leftPct > 52 ? "auto" : "0px",
                            right: locatedHighlight.leftPct > 52 ? "0px" : "auto",
                          }}
                          className={`absolute ${placePillAbove ? "bottom-[calc(100%+8px)]" : "top-[calc(100%+8px)]"} z-40 w-max min-w-[220px] max-w-[min(380px,82vw)] rounded-md border px-2.5 py-1.5 shadow-lg flex items-start gap-2 ${PILL_BADGE_STYLES[locatedHighlight.tone]}`}
                        >
                          <AppIcon
                            name={
                              locatedHighlight.tone === "crimson"
                                ? "gpp_bad"
                                : locatedHighlight.tone === "ochre"
                                  ? "schedule"
                                  : "verified"
                            }
                            className="w-[15px] h-[15px] mt-0.5 shrink-0"
                          />
                          <span className="font-mono text-[11px] font-semibold leading-snug">
                            {locatedHighlight.tagLabel}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                {isCurrentPdfReady &&
                  !locatedHighlight &&
                  fallbackTag &&
                  (subPhase === "locating" || subPhase === "highlighting") && (
                    <div
                      ref={fallbackFocusRef}
                      style={{ top: "38%" }}
                      className={`pointer-events-none absolute left-4 right-4 rounded-md border px-3 py-2 shadow-md z-30 flex items-center gap-2 ${PILL_BADGE_STYLES[fallbackTag.tone]}`}
                    >
                      <AppIcon name="verified" className="w-[15px] h-[15px] shrink-0" />
                      <span className="font-mono text-[11px] font-semibold leading-snug">
                        {fallbackTag.label}
                      </span>
                    </div>
                  )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-5 gap-2 shrink-0">
            {docs.map((d, idx) => {
              const isCurrent = idx === activeDocIndex;
              const isVisited = idx < activeDocIndex || isFinished;
              return (
                <div
                  key={d.slotKey}
                  className={`px-2 py-1.5 rounded text-center font-mono text-[10px] border transition-colors ${
                    isCurrent
                      ? "bg-terracotta-soft border-terracotta text-on-terracotta-soft font-semibold"
                      : isVisited && auditResult
                        ? "bg-sage-soft border-sage/60 text-on-sage-soft"
                        : "bg-surface-elevated border-outline text-on-surface-variant"
                  }`}
                >
                  {d.slotIndex} · {d.slotTitle.split(" ")[0]}
                </div>
              );
            })}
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
