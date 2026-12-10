"use client";

import { useMemo, type RefObject } from "react";
import { AppIcon } from "@/components/AppIcon";
import { placePills, type PillAnchorBox, type PillDimensions } from "@/lib/client/pdf-evidence-locator";
import type { LocatedEvidenceBox } from "@/lib/client/pdf-evidence-resolver";
import type { DocumentScanStatus } from "@/lib/client/scan-reveal";
import type { EvidenceFindingKind, InspectionDocInput } from "@/lib/guidance/doc-highlight-queries";

const BOX_TONE_STYLES: Readonly<Record<EvidenceFindingKind, string>> = {
  violation: "border-crimson bg-crimson/18",
  pass: "border-sage bg-sage/18",
  info: "border-espresso bg-ochre/20",
};

const PILL_KIND_STYLES: Readonly<Record<EvidenceFindingKind, string>> = {
  violation: "bg-crimson-soft border-crimson text-on-crimson-soft",
  pass: "bg-sage-soft border-sage text-on-sage-soft",
  info: "bg-surface-elevated border-outline-strong text-on-surface",
};

function getKindSymbolPrefix(kind: EvidenceFindingKind): string {
  switch (kind) {
    case "violation":
      return "✕ Violation";
    case "pass":
      return "✓ Verified";
    case "info":
      return "ℹ";
  }
}

function estimatePillDimensions(
  kind: EvidenceFindingKind,
  tagLabel: string,
  maxWidth: number
): PillDimensions {
  const fullText = `${getKindSymbolPrefix(kind)} · ${tagLabel}`;
  const cappedW = Math.min(
    Math.max(160, maxWidth - 16),
    Math.max(170, Math.round(fullText.length * 6.7 + 28))
  );
  const charsPerLine = Math.max(18, Math.floor((cappedW - 22) / 6.7));
  const lines = Math.max(1, Math.ceil(fullText.length / charsPerLine));
  return {
    width: cappedW,
    height: lines > 1 ? 46 : 30,
  };
}

function EvidenceBoxesOverlay({
  boxes,
  revealedIds,
  pulsingFindingId,
  viewportWidth,
  viewportHeight,
  boxElementRefs,
}: {
  boxes: ReadonlyArray<LocatedEvidenceBox>;
  revealedIds: ReadonlySet<string>;
  pulsingFindingId: string | null;
  viewportWidth: number;
  viewportHeight: number;
  boxElementRefs: RefObject<Map<string, HTMLDivElement>>;
}) {
  const revealedBoxes = useMemo(
    () => boxes.filter((b) => revealedIds.has(b.findingId)),
    [boxes, revealedIds]
  );

  const placedPills = useMemo(() => {
    if (revealedBoxes.length === 0 || viewportWidth <= 0 || viewportHeight <= 0) return [];
    const anchors: PillAnchorBox[] = revealedBoxes.map((b) => ({
      id: b.id,
      left: b.left,
      top: b.top,
      width: b.width,
      height: b.height,
    }));
    const sizes = new Map<string, PillDimensions>();
    for (const box of revealedBoxes) {
      sizes.set(box.id, estimatePillDimensions(box.kind, box.tagLabel, viewportWidth));
    }
    return placePills(anchors, sizes, { width: viewportWidth, height: viewportHeight });
  }, [revealedBoxes, viewportWidth, viewportHeight]);

  const boxById = useMemo(() => new Map(revealedBoxes.map((b) => [b.id, b])), [revealedBoxes]);

  return (
    <>
      {boxes.map((box) => {
        const revealed = revealedIds.has(box.findingId);
        const isPulsing = pulsingFindingId === box.findingId;
        const primaryRect = box.rects[0] ?? box;
        const pulseCls = isPulsing ? "evidence-pulse-active z-30" : "z-25";
        return (
          <div key={box.id}>
            <div
              ref={(el) => {
                if (el) boxElementRefs.current?.set(box.id, el);
                else boxElementRefs.current?.delete(box.id);
              }}
              data-testid="evidence-box"
              data-finding-id={box.findingId}
              data-top={Math.round(box.revealTop)}
              data-revealed={revealed ? "true" : "false"}
              data-pulsing={isPulsing ? "true" : "false"}
              style={{
                left: `${primaryRect.left}px`,
                top: `${primaryRect.top}px`,
                width: `${primaryRect.width}px`,
                height: `${primaryRect.height}px`,
              }}
              className={`pointer-events-none absolute rounded-sm border-2 transition-opacity duration-150 ${pulseCls} ${
                BOX_TONE_STYLES[box.kind]
              } ${revealed ? "opacity-100" : "opacity-0"}`}
            />
            {box.rects.slice(1).map((seg, idx) => (
              <div
                key={`${box.id}-seg-${idx}`}
                aria-hidden="true"
                style={{
                  left: `${seg.left}px`,
                  top: `${seg.top}px`,
                  width: `${seg.width}px`,
                  height: `${seg.height}px`,
                }}
                className={`pointer-events-none absolute rounded-sm border-2 transition-opacity duration-150 ${pulseCls} ${
                  BOX_TONE_STYLES[box.kind]
                } ${revealed ? "opacity-100" : "opacity-0"}`}
              />
            ))}
          </div>
        );
      })}

      {placedPills.map((pill) => {
        const box = boxById.get(pill.id);
        if (!box) return null;
        if (pill.collapsed) {
          return (
            <div
              key={`pill-${pill.id}`}
              aria-hidden="true"
              style={{
                left: `${pill.left}px`,
                top: `${pill.top}px`,
                width: `${pill.width}px`,
                height: `${pill.height}px`,
              }}
              className={`pointer-events-none absolute rounded-full border z-35 flex items-center justify-center font-mono text-[10px] font-bold shadow ${
                PILL_KIND_STYLES[box.kind]
              }`}
            >
              {pill.markerNumber}
            </div>
          );
        }
        return (
          <div
            key={`pill-${pill.id}`}
            aria-hidden="true"
            style={{
              left: `${pill.left}px`,
              top: `${pill.top}px`,
              width: `${pill.width}px`,
            }}
            className={`pointer-events-none absolute rounded border px-2 py-1 z-35 shadow-md font-mono text-[11px] font-semibold leading-snug transition-opacity duration-150 ${
              PILL_KIND_STYLES[box.kind]
            }`}
          >
            <span className="font-bold">{getKindSymbolPrefix(box.kind)}</span>
            <span> · {box.tagLabel}</span>
          </div>
        );
      })}
    </>
  );
}

function PdfCanvasStage(params: {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  beamRef: RefObject<HTMLDivElement | null>;
  boxElementRefs: RefObject<Map<string, HTMLDivElement>>;
  activeDoc: InspectionDocInput | undefined;
  displayName: string;
  isCurrentPdfReady: boolean;
  renderingPage: boolean;
  pdfRenderError: string | null;
  hasTextLayer: boolean;
  showBeam: boolean;
  viewportWidth: number;
  viewportHeight: number;
  pageBoxes: ReadonlyArray<LocatedEvidenceBox>;
  revealedIds: ReadonlySet<string>;
  pulsingFindingId: string | null;
}) {
  const {
    canvasRef,
    beamRef,
    boxElementRefs,
    activeDoc,
    displayName,
    isCurrentPdfReady,
    renderingPage,
    pdfRenderError,
    hasTextLayer,
    showBeam,
    viewportWidth,
    viewportHeight,
    pageBoxes,
    revealedIds,
    pulsingFindingId,
  } = params;
  const stageStyle =
    isCurrentPdfReady && viewportWidth > 0
      ? { width: `${viewportWidth}px`, height: `${viewportHeight}px` }
      : undefined;

  return (
    <div className="relative inline-block shrink-0" style={stageStyle}>
      <canvas
        ref={canvasRef}
        aria-label={`Rendered PDF canvas for ${displayName}`}
        className={`rounded shadow-sm border border-outline/60 bg-white ${isCurrentPdfReady ? "block" : "hidden"}`}
      />
      {!isCurrentPdfReady && renderingPage && (
        <div className="w-[460px] max-w-full h-[520px] rounded border border-dashed border-outline bg-surface/50 flex flex-col items-center justify-center gap-2 text-on-surface-variant">
          <AppIcon name="progress_activity" className="w-6 h-6 text-terracotta animate-spin" />
          <span className="font-mono text-[11px]">Rendering PDF page &amp; indexing text layer…</span>
        </div>
      )}
      {!isCurrentPdfReady && pdfRenderError && (
        <div className="w-[460px] max-w-full p-6 rounded border border-outline bg-surface/60 text-center font-mono text-[11px] text-on-surface-variant">
          {pdfRenderError}
        </div>
      )}
      {isCurrentPdfReady && (
        <>
          <div
            ref={beamRef}
            data-testid="scan-beam"
            aria-hidden="true"
            style={{ top: 0, transform: "translateY(0px)" }}
            className={`pointer-events-none absolute left-0 right-0 h-[3px] bg-gradient-to-r from-transparent via-terracotta to-transparent shadow-[0_0_16px_3px_rgba(217,93,57,0.52)] z-30 transition-opacity duration-150 ${
              showBeam ? "opacity-100" : "opacity-0"
            }`}
          />
          {hasTextLayer && (
            <EvidenceBoxesOverlay
              key={activeDoc?.slotKey ?? "empty"}
              boxes={pageBoxes}
              revealedIds={revealedIds}
              pulsingFindingId={pulsingFindingId}
              viewportWidth={viewportWidth}
              viewportHeight={viewportHeight}
              boxElementRefs={boxElementRefs}
            />
          )}
        </>
      )}
    </div>
  );
}

/** Left-pane PDF / scanned image viewport with rAF-driven linear scan beam and coordinate-locked overlays. */
export function InspectorDocumentViewport({
  viewportRef,
  canvasRef,
  beamRef,
  boxElementRefs,
  activeDoc,
  displayName,
  isImageFile,
  imagePreviewUrl,
  isCurrentPdfReady,
  renderingPage,
  pdfRenderError,
  hasTextLayer,
  scanStatus,
  reducedMotion,
  currentPage,
  numPages,
  viewportWidth,
  viewportHeight,
  pageBoxes,
  revealedIds,
  pulsingFindingId,
}: {
  viewportRef: RefObject<HTMLDivElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  beamRef: RefObject<HTMLDivElement | null>;
  boxElementRefs: RefObject<Map<string, HTMLDivElement>>;
  activeDoc: InspectionDocInput | undefined;
  displayName: string;
  isImageFile: boolean;
  imagePreviewUrl: string | null;
  isCurrentPdfReady: boolean;
  renderingPage: boolean;
  pdfRenderError: string | null;
  hasTextLayer: boolean;
  scanStatus: DocumentScanStatus;
  reducedMotion: boolean;
  currentPage: number;
  numPages: number;
  viewportWidth: number;
  viewportHeight: number;
  pageBoxes: ReadonlyArray<LocatedEvidenceBox>;
  revealedIds: ReadonlySet<string>;
  pulsingFindingId: string | null;
}) {
  const showBeam = scanStatus === "SCANNING" && !reducedMotion && isCurrentPdfReady && hasTextLayer;
  const showNoTextBanner = !isImageFile && isCurrentPdfReady && !hasTextLayer;
  const pageBadge = numPages > 0 && !isImageFile ? ` · p.${currentPage}/${numPages}` : "";
  const slotMeta = activeDoc ? `${activeDoc.slotIndex} · ${activeDoc.slotTitle}${pageBadge}` : pageBadge;

  return (
    <div className="flex flex-col gap-2.5 min-w-0">
      <div className="flex items-center justify-between gap-2 px-1">
        <span className="font-mono text-mono-sm text-on-surface font-semibold truncate">{displayName}</span>
        <span className="font-mono text-[11px] text-on-surface-variant shrink-0">{slotMeta}</span>
      </div>

      {showNoTextBanner && (
        <div
          role="status"
          data-testid="no-text-layer-banner"
          className="rounded border border-ochre/65 bg-ochre-soft px-3 py-2 flex items-center gap-2 font-mono text-[11px] text-on-ochre-soft"
        >
          <AppIcon name="warning" className="w-4 h-4 shrink-0" />
          <span>No vector text layer / exact coordinates unavailable — verify directly on PDF</span>
        </div>
      )}

      <div
        ref={viewportRef}
        role="region"
        aria-label={`PDF document viewport for ${displayName}`}
        tabIndex={0}
        className="relative rounded-lg border border-outline bg-surface-subtle overflow-auto h-[480px] sm:h-[540px] flex items-start justify-center p-3 focus-visible:outline-2 focus-visible:outline-terracotta focus-visible:outline-offset-[-2px]"
      >
        {isImageFile && imagePreviewUrl ? (
          <div className="relative inline-block max-w-full">
            {/* eslint-disable-next-line @next/next/no-img-element -- Client-side blob ObjectURL scan cannot use Next.js Image loader */}
            <img
              src={imagePreviewUrl}
              alt={displayName}
              className="max-w-full h-auto rounded border border-outline/60 object-contain"
            />
          </div>
        ) : (
          <PdfCanvasStage
            canvasRef={canvasRef}
            beamRef={beamRef}
            boxElementRefs={boxElementRefs}
            activeDoc={activeDoc}
            displayName={displayName}
            isCurrentPdfReady={isCurrentPdfReady}
            renderingPage={renderingPage}
            pdfRenderError={pdfRenderError}
            hasTextLayer={hasTextLayer}
            showBeam={showBeam}
            viewportWidth={viewportWidth}
            viewportHeight={viewportHeight}
            pageBoxes={pageBoxes}
            revealedIds={revealedIds}
            pulsingFindingId={pulsingFindingId}
          />
        )}
      </div>
    </div>
  );
}
