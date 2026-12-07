"use client";

import React, { type RefObject } from "react";
import { AppIcon } from "@/components/AppIcon";
import type { LocatedHighlightBox } from "@/lib/extraction/pdf-text-locator";
import type { InspectionDocInput } from "@/lib/guidance/doc-highlight-queries";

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

const TONE_BADGE_ICON: Record<LocatedHighlightBox["tone"], "gpp_bad" | "schedule" | "verified"> = {
  crimson: "gpp_bad",
  ochre: "schedule",
  sage: "verified",
  terracotta: "verified",
};

function HighlightOverlay({
  box,
  subPhase,
  highlightBoxRef,
}: {
  box: LocatedHighlightBox;
  subPhase: "reading" | "locating" | "highlighting";
  highlightBoxRef: RefObject<HTMLDivElement | null>;
}) {
  const placePillAbove = box.topPct > 62;
  const alignRight = box.leftPct > 52;
  return (
    <div
      ref={highlightBoxRef}
      style={{
        left: `${box.leftPct}%`,
        top: `${box.topPct}%`,
        width: `${box.widthPct}%`,
        height: `${box.heightPct}%`,
      }}
      className={`pointer-events-none absolute rounded-sm border-2 z-30 transition-all duration-200 ${HIGHLIGHT_BOX_STYLES[box.tone]} ${
        subPhase === "highlighting" ? "opacity-100 scale-100" : "opacity-80 scale-[0.99]"
      }`}
    >
      {subPhase === "highlighting" && (
        <div
          style={{ left: alignRight ? "auto" : "0px", right: alignRight ? "0px" : "auto" }}
          className={`absolute ${placePillAbove ? "bottom-[calc(100%+8px)]" : "top-[calc(100%+8px)]"} z-40 w-max min-w-[220px] max-w-[min(380px,82vw)] rounded-md border px-2.5 py-1.5 shadow-lg flex items-start gap-2 ${PILL_BADGE_STYLES[box.tone]}`}
        >
          <AppIcon name={TONE_BADGE_ICON[box.tone]} className="w-[15px] h-[15px] mt-0.5 shrink-0" />
          <span className="font-mono text-[11px] font-semibold leading-snug">{box.tagLabel}</span>
        </div>
      )}
    </div>
  );
}

function ScannedImageViewportContent({
  imagePreviewUrl,
  altName,
  isRunning,
  laserTopPct,
  fallbackTag,
  showLocateOrHighlight,
  fallbackFocusRef,
}: {
  imagePreviewUrl: string;
  altName: string;
  isRunning: boolean;
  laserTopPct: number;
  fallbackTag: { label: string; tone: LocatedHighlightBox["tone"] } | null;
  showLocateOrHighlight: boolean;
  fallbackFocusRef: RefObject<HTMLDivElement | null>;
}) {
  return (
    <div className="relative inline-block max-w-full">
      {/* eslint-disable-next-line @next/next/no-img-element -- Client-side blob ObjectURL scan cannot use Next.js Image loader */}
      <img
        src={imagePreviewUrl}
        alt={altName}
        className="max-w-full h-auto rounded border border-outline/60 object-contain"
      />
      {isRunning && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-0 right-0 h-1 bg-gradient-to-r from-transparent via-terracotta to-transparent shadow-[0_0_14px_3px_rgba(217,93,57,0.48)] z-20 transition-[top] duration-700 ease-in-out"
          style={{ top: `${laserTopPct}%` }}
        />
      )}
      {fallbackTag && showLocateOrHighlight && (
        <div
          ref={fallbackFocusRef}
          style={{ top: "36%" }}
          className={`absolute left-3 right-3 rounded-md border px-3 py-2 shadow-md z-30 flex items-center gap-2 ${PILL_BADGE_STYLES[fallbackTag.tone]}`}
        >
          <AppIcon name="document_scanner" className="w-4 h-4 shrink-0" />
          <span className="font-mono text-[11px] font-semibold leading-snug">{fallbackTag.label}</span>
        </div>
      )}
    </div>
  );
}

function PdfCanvasViewportContent({
  canvasRef,
  docName,
  isCurrentPdfReady,
  renderingPage,
  pdfRenderError,
  isRunning,
  laserTopPct,
  locatedHighlight,
  fallbackTag,
  subPhase,
  showLocateOrHighlight,
  highlightBoxRef,
  fallbackFocusRef,
}: {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  docName: string;
  isCurrentPdfReady: boolean;
  renderingPage: boolean;
  pdfRenderError: string | null;
  isRunning: boolean;
  laserTopPct: number;
  locatedHighlight: LocatedHighlightBox | null;
  fallbackTag: { label: string; tone: LocatedHighlightBox["tone"] } | null;
  subPhase: "reading" | "locating" | "highlighting";
  showLocateOrHighlight: boolean;
  highlightBoxRef: RefObject<HTMLDivElement | null>;
  fallbackFocusRef: RefObject<HTMLDivElement | null>;
}) {
  return (
    <div className="relative inline-block max-w-full">
      <canvas
        ref={canvasRef}
        aria-label={`Rendered PDF canvas for ${docName}`}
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
      {isCurrentPdfReady && locatedHighlight && showLocateOrHighlight && (
        <HighlightOverlay box={locatedHighlight} subPhase={subPhase} highlightBoxRef={highlightBoxRef} />
      )}
      {isCurrentPdfReady && !locatedHighlight && fallbackTag && showLocateOrHighlight && (
        <div
          ref={fallbackFocusRef}
          style={{ top: "38%" }}
          className={`pointer-events-none absolute left-4 right-4 rounded-md border px-3 py-2 shadow-md z-30 flex items-center gap-2 ${PILL_BADGE_STYLES[fallbackTag.tone]}`}
        >
          <AppIcon name="verified" className="w-[15px] h-[15px] shrink-0" />
          <span className="font-mono text-[11px] font-semibold leading-snug">{fallbackTag.label}</span>
        </div>
      )}
    </div>
  );
}

/** Left-pane PDF / scanned image viewport with active laser progress indicator and highlight overlays. */
export function InspectorDocumentViewport({
  viewportRef,
  canvasRef,
  highlightBoxRef,
  fallbackFocusRef,
  activeDoc,
  isImageFile,
  imagePreviewUrl,
  isCurrentPdfReady,
  renderingPage,
  pdfRenderError,
  locatedHighlight,
  fallbackTag,
  subPhase,
  isRunning,
  laserTopPct,
}: {
  viewportRef: RefObject<HTMLDivElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  highlightBoxRef: RefObject<HTMLDivElement | null>;
  fallbackFocusRef: RefObject<HTMLDivElement | null>;
  activeDoc: InspectionDocInput | undefined;
  isImageFile: boolean;
  imagePreviewUrl: string | null;
  isCurrentPdfReady: boolean;
  renderingPage: boolean;
  pdfRenderError: string | null;
  locatedHighlight: LocatedHighlightBox | null;
  fallbackTag: { label: string; tone: LocatedHighlightBox["tone"] } | null;
  subPhase: "reading" | "locating" | "highlighting";
  isRunning: boolean;
  laserTopPct: number;
}) {
  const showLocateOrHighlight = subPhase === "locating" || subPhase === "highlighting";

  return (
    <div
      ref={viewportRef}
      tabIndex={0}
      role="region"
      aria-label="Inspectable Document Preview Scroll Area"
      className="relative flex-1 min-h-0 rounded-lg border border-outline bg-surface-elevated overflow-y-auto overflow-x-auto p-4 flex justify-center items-start focus-visible:outline-2 focus-visible:outline-terracotta"
    >
      {isImageFile && imagePreviewUrl ? (
        <ScannedImageViewportContent
          imagePreviewUrl={imagePreviewUrl}
          altName={activeDoc?.file.name ?? "Scanned document"}
          isRunning={isRunning}
          laserTopPct={laserTopPct}
          fallbackTag={fallbackTag}
          showLocateOrHighlight={showLocateOrHighlight}
          fallbackFocusRef={fallbackFocusRef}
        />
      ) : (
        <PdfCanvasViewportContent
          canvasRef={canvasRef}
          docName={activeDoc?.file.name ?? "document"}
          isCurrentPdfReady={isCurrentPdfReady}
          renderingPage={renderingPage}
          pdfRenderError={pdfRenderError}
          isRunning={isRunning}
          laserTopPct={laserTopPct}
          locatedHighlight={locatedHighlight}
          fallbackTag={fallbackTag}
          subPhase={subPhase}
          showLocateOrHighlight={showLocateOrHighlight}
          highlightBoxRef={highlightBoxRef}
          fallbackFocusRef={fallbackFocusRef}
        />
      )}
    </div>
  );
}
