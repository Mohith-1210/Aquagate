"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import {
  analyzePageText,
  buildPageTextIndex,
  type PdfTextItemLike,
  type PdfTextStyleLike,
  type PdfViewportLike,
  type TextWidthMeasureFn,
} from "@/lib/client/pdf-evidence-locator";
import {
  resolveEvidenceBoxesForDocument,
  type CachedPageTextData,
  type LocatedEvidenceBox,
} from "@/lib/client/pdf-evidence-resolver";
import { buildEvidenceQueriesForDoc } from "@/lib/guidance/doc-highlight-queries";
import type { AuditRunResult, MandatoryDocKey } from "@/types/audit";

interface RawTextContentCacheEntry {
  pageNumber: number;
  items: ReadonlyArray<PdfTextItemLike | Record<string, unknown>>;
  styles?: Readonly<Record<string, PdfTextStyleLike>>;
  hasTextLayer: boolean;
}

/** Snapshot of rendered canvas + resolved evidence boxes for the active PDF page. */
export interface RenderedPageSnapshot {
  file: File;
  pageNumber: number;
  numPages: number;
  viewportWidth: number;
  viewportHeight: number;
  hasTextLayer: boolean;
  boxes: LocatedEvidenceBox[];
  unmatchedFindingIds: string[];
  phase: "ready" | "error";
  errorMessage?: string;
}

function createCanvasTextMeasurer(): TextWidthMeasureFn | undefined {
  if (typeof document === "undefined") return undefined;
  const offscreen = document.createElement("canvas");
  const ctx = offscreen.getContext("2d");
  if (!ctx) return undefined;
  return (text: string, fontFamily: string, fontSize: number) => {
    ctx.font = `${fontSize}px ${fontFamily}`;
    return ctx.measureText(text).width;
  };
}

function computeFitScale(containerWidth: number | undefined, basePageWidth: number): number {
  const usable = containerWidth && containerWidth > 0 ? Math.max(260, containerWidth - 32) : 600;
  return Math.min(2.0, Math.max(0.5, usable / Math.max(1, basePageWidth)));
}

function buildViewportAdapter(rawViewport: {
  width: number;
  height: number;
  scale: number;
  convertToViewportPoint: (x: number, y: number) => number[];
}): PdfViewportLike {
  return {
    width: rawViewport.width,
    height: rawViewport.height,
    scale: rawViewport.scale,
    convertToViewportPoint: (x: number, y: number) => rawViewport.convertToViewportPoint(x, y),
  };
}

async function indexSinglePdfPage(params: {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  safePage: number;
  renderedPage: PDFPageProxy;
  renderedViewport: ReturnType<PDFPageProxy["getViewport"]>;
  containerWidth: number | undefined;
  textCache: Map<number, RawTextContentCacheEntry>;
  isStale: () => boolean;
}): Promise<CachedPageTextData | null> {
  const { pdfDoc, pageNumber, safePage, renderedPage, renderedViewport, containerWidth, textCache, isStale } =
    params;
  try {
    const targetPage = pageNumber === safePage ? renderedPage : await pdfDoc.getPage(pageNumber);
    const pVp =
      pageNumber === safePage
        ? renderedViewport
        : targetPage.getViewport({
            scale: computeFitScale(containerWidth, targetPage.getViewport({ scale: 1 }).width),
          });
    let rawEntry = textCache.get(pageNumber);
    if (!rawEntry) {
      const textContent = await targetPage.getTextContent({ includeMarkedContent: false });
      if (isStale()) return null;
      const items = textContent.items as Array<Record<string, unknown>>;
      rawEntry = {
        pageNumber,
        items: items as ReadonlyArray<PdfTextItemLike | Record<string, unknown>>,
        styles: textContent.styles as Readonly<Record<string, PdfTextStyleLike>>,
        hasTextLayer: analyzePageText({ items }).hasTextLayer,
      };
      textCache.set(pageNumber, rawEntry);
    }
    if (pageNumber !== safePage) targetPage.cleanup();

    return {
      pageNumber,
      viewport: buildViewportAdapter(pVp),
      items: rawEntry.items,
      styles: rawEntry.styles,
      index: buildPageTextIndex(rawEntry.items, rawEntry.styles),
      hasTextLayer: rawEntry.hasTextLayer,
    };
  } catch {
    return {
      pageNumber,
      viewport: buildViewportAdapter(renderedViewport),
      items: [],
      index: buildPageTextIndex([]),
      hasTextLayer: false,
    };
  }
}

async function renderPageAndExtractText(params: {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  targetCanvas: HTMLCanvasElement;
  containerWidth: number | undefined;
  textCache: Map<number, RawTextContentCacheEntry>;
  isStale: () => boolean;
  onTaskCreated: (task: { cancel: () => void; promise: Promise<unknown> }) => void;
}): Promise<{
  viewportWidth: number;
  viewportHeight: number;
  numPages: number;
  cachedPages: CachedPageTextData[];
} | null> {
  const { pdfDoc, pageNumber, targetCanvas, containerWidth, textCache, isStale, onTaskCreated } = params;
  const safePage = Math.min(Math.max(1, pageNumber), pdfDoc.numPages);
  const page: PDFPageProxy = await pdfDoc.getPage(safePage);
  if (isStale()) return null;

  const baseVp = page.getViewport({ scale: 1 });
  const scale = computeFitScale(containerWidth, baseVp.width);
  const viewport = page.getViewport({ scale });
  const dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1.5) : 1.5;
  const ctx = targetCanvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");

  targetCanvas.width = Math.floor(viewport.width * dpr);
  targetCanvas.height = Math.floor(viewport.height * dpr);
  targetCanvas.style.width = `${Math.floor(viewport.width)}px`;
  targetCanvas.style.height = `${Math.floor(viewport.height)}px`;
  ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);

  const task = page.render({
    canvasContext: ctx,
    viewport,
    canvas: targetCanvas,
    transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
  });
  onTaskCreated(task);
  await task.promise;
  if (isStale()) return null;

  const pagesToIndex = Math.min(pdfDoc.numPages, 4);
  const cachedPages: CachedPageTextData[] = [];
  for (let p = 1; p <= pagesToIndex; p += 1) {
    if (isStale()) return null;
    const entry = await indexSinglePdfPage({
      pdfDoc,
      pageNumber: p,
      safePage,
      renderedPage: page,
      renderedViewport: viewport,
      containerWidth,
      textCache,
      isStale,
    });
    if (!entry) return null;
    cachedPages.push(entry);
  }

  page.cleanup();
  return {
    viewportWidth: Math.floor(viewport.width),
    viewportHeight: Math.floor(viewport.height),
    numPages: pdfDoc.numPages,
    cachedPages,
  };
}

/**
 * Loads one shared `pdfjs-dist` document per file, renders the target page canvas,
 * caches per-page `getTextContent`, recomputes evidence rectangles on resize, and cleans up resources.
 */
export function usePdfDocumentPreview(params: {
  activeFile: File | null;
  activeSlotKey: MandatoryDocKey | null;
  isImageFile: boolean;
  targetPageNumber: number;
  auditResult: AuditRunResult | null;
  sessionKey: number;
  viewportRef: RefObject<HTMLDivElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
}) {
  const {
    activeFile,
    activeSlotKey,
    isImageFile,
    targetPageNumber,
    auditResult,
    sessionKey,
    viewportRef,
    canvasRef,
  } = params;

  const sharedDocRef = useRef<{
    file: File;
    promise: Promise<PDFDocumentProxy>;
    destroy: () => void;
    textCache: Map<number, RawTextContentCacheEntry>;
  } | null>(null);
  const requestIdRef = useRef(0);
  const measureFn = useMemo(() => createCanvasTextMeasurer(), []);

  const [renderMeta, setRenderMeta] = useState<{
    file: File;
    pageNumber: number;
    numPages: number;
    viewportWidth: number;
    viewportHeight: number;
    cachedPages: CachedPageTextData[];
    phase: "ready" | "error";
    errorMessage?: string;
  } | null>(null);
  const [resizeTick, setResizeTick] = useState(0);

  const destroyCurrentDoc = useCallback(() => {
    sharedDocRef.current?.destroy();
    sharedDocRef.current = null;
  }, []);

  useEffect(() => {
    destroyCurrentDoc();
  }, [sessionKey, destroyCurrentDoc]);

  useEffect(() => {
    return () => destroyCurrentDoc();
  }, [destroyCurrentDoc]);

  const acquirePdf = useCallback((file: File): Promise<PDFDocumentProxy> => {
    if (sharedDocRef.current?.file === file) {
      return sharedDocRef.current.promise;
    }
    sharedDocRef.current?.destroy();
    let loadingTask: { destroy: () => Promise<void> } | null = null;
    let disposed = false;

    const promise = (async () => {
      const pdfjsLib = await import("pdfjs-dist");
      pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      const buffer = await file.arrayBuffer();
      const task = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
      if (disposed) {
        void task.destroy().catch(() => {});
        throw new Error("PDF loader disposed");
      }
      loadingTask = task;
      return task.promise;
    })();

    sharedDocRef.current = {
      file,
      promise,
      textCache: new Map(),
      destroy: () => {
        disposed = true;
        sharedDocRef.current?.textCache.clear();
        if (loadingTask) void loadingTask.destroy().catch(() => {});
      },
    };
    return promise;
  }, []);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let rafId: number | null = null;
    const observer = new ResizeObserver(() => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        setResizeTick((t) => t + 1);
      });
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [viewportRef]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas) canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    if (!activeFile || isImageFile) return;

    const reqId = ++requestIdRef.current;
    let activeRenderTask: { cancel: () => void; promise: Promise<unknown> } | null = null;
    const isStale = () => requestIdRef.current !== reqId;

    const run = async () => {
      const targetCanvas = canvasRef.current;
      if (!targetCanvas) return;
      try {
        const pdfDoc = await acquirePdf(activeFile);
        if (isStale()) return;
        const textCache = sharedDocRef.current?.textCache ?? new Map<number, RawTextContentCacheEntry>();
        const outcome = await renderPageAndExtractText({
          pdfDoc,
          pageNumber: targetPageNumber,
          targetCanvas,
          containerWidth: viewportRef.current?.clientWidth,
          textCache,
          isStale,
          onTaskCreated: (task) => {
            activeRenderTask = task;
          },
        });
        if (!outcome || isStale()) return;
        setRenderMeta({
          file: activeFile,
          pageNumber: Math.min(Math.max(1, targetPageNumber), outcome.numPages),
          numPages: outcome.numPages,
          viewportWidth: outcome.viewportWidth,
          viewportHeight: outcome.viewportHeight,
          cachedPages: outcome.cachedPages,
          phase: "ready",
        });
      } catch (err) {
        const errName = err instanceof Error ? err.name : "";
        if (!isStale() && errName !== "RenderingCancelledException") {
          setRenderMeta({
            file: activeFile,
            pageNumber: targetPageNumber,
            numPages: 1,
            viewportWidth: 600,
            viewportHeight: 800,
            cachedPages: [],
            phase: "error",
            errorMessage: "Preview unavailable — audited via multimodal reader",
          });
        }
      }
    };

    void run();
    return () => {
      requestIdRef.current += 1;
      try {
        activeRenderTask?.cancel();
      } catch {
        // Ignore cancellation errors on torn-down render tasks
      }
    };
  }, [activeFile, isImageFile, targetPageNumber, resizeTick, viewportRef, canvasRef, acquirePdf]);

  const imagePreviewUrl = useMemo(() => {
    if (!activeFile || !isImageFile || typeof URL === "undefined") return null;
    return URL.createObjectURL(activeFile);
  }, [activeFile, isImageFile]);

  useEffect(() => {
    if (!imagePreviewUrl) return;
    return () => URL.revokeObjectURL(imagePreviewUrl);
  }, [imagePreviewUrl]);

  const snapshot: RenderedPageSnapshot | null = useMemo(() => {
    if (!activeFile || !activeSlotKey || isImageFile) return null;
    if (renderMeta?.file !== activeFile) return null;
    if (renderMeta.phase === "error") {
      return {
        file: activeFile,
        pageNumber: renderMeta.pageNumber,
        numPages: renderMeta.numPages,
        viewportWidth: renderMeta.viewportWidth,
        viewportHeight: renderMeta.viewportHeight,
        hasTextLayer: false,
        boxes: [],
        unmatchedFindingIds: [],
        phase: "error",
        errorMessage: renderMeta.errorMessage,
      };
    }
    const queries = buildEvidenceQueriesForDoc(activeSlotKey, auditResult);
    const resolution = resolveEvidenceBoxesForDocument({
      pages: renderMeta.cachedPages,
      queries,
      measure: measureFn,
    });
    return {
      file: activeFile,
      pageNumber: renderMeta.pageNumber,
      numPages: renderMeta.numPages,
      viewportWidth: renderMeta.viewportWidth,
      viewportHeight: renderMeta.viewportHeight,
      hasTextLayer: resolution.hasAnyTextLayer,
      boxes: resolution.boxes,
      unmatchedFindingIds: resolution.unmatchedFindingIds,
      phase: "ready",
    };
  }, [activeFile, activeSlotKey, isImageFile, renderMeta, auditResult, measureFn]);

  return {
    snapshot,
    isCurrentPdfReady: Boolean(
      snapshot &&
      snapshot.phase === "ready" &&
      snapshot.pageNumber === Math.min(targetPageNumber, snapshot.numPages)
    ),
    renderingPage: Boolean(activeFile && !isImageFile && renderMeta?.file !== activeFile),
    pdfRenderError: snapshot?.phase === "error" ? (snapshot.errorMessage ?? "Preview unavailable") : null,
    imagePreviewUrl,
  };
}
