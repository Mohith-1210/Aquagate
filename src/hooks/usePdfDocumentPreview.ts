"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { buildCandidateQueriesForDoc } from "@/lib/guidance/doc-highlight-queries";
import {
  buildPdfLineClusters,
  locateBestTextBoxAcrossPages,
  type CandidateQuery,
  type ExtractedPdfPageData,
  type LocatedHighlightBox,
} from "@/lib/extraction/pdf-text-locator";
import type { AuditRunResult, MandatoryDocKey } from "@/types/audit";

async function paintPdfPageToCanvas(params: {
  pdfDoc: PDFDocumentProxy;
  targetPageNumber: number;
  targetCanvas: HTMLCanvasElement;
  viewportRef: RefObject<HTMLDivElement | null>;
  isCancelled: () => boolean;
  onTaskCreated: (task: { cancel: () => void; promise: Promise<unknown> }) => void;
}): Promise<number | "cancelled" | "no_context"> {
  const { pdfDoc, targetPageNumber, targetCanvas, viewportRef, isCancelled, onTaskCreated } = params;
  const safePage = Math.min(Math.max(1, targetPageNumber), pdfDoc.numPages);
  const page = await pdfDoc.getPage(safePage);
  if (isCancelled()) return "cancelled";

  const cw = viewportRef.current?.clientWidth;
  const containerWidth = cw ? Math.max(460, cw - 40) : 620;
  const scale = Math.min(2.0, Math.max(1.0, containerWidth / page.getViewport({ scale: 1 }).width));
  const viewport = page.getViewport({ scale });
  const dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1.5) : 1.5;
  const ctx = targetCanvas.getContext("2d");
  if (!ctx) return "no_context";

  targetCanvas.width = Math.floor(viewport.width * dpr);
  targetCanvas.height = Math.floor(viewport.height * dpr);
  targetCanvas.style.width = `${Math.floor(viewport.width)}px`;
  targetCanvas.style.height = "auto";
  ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);

  const task = page.render({
    canvasContext: ctx,
    viewport,
    canvas: targetCanvas,
    transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
  });
  onTaskCreated(task);
  await task.promise;
  return isCancelled() ? "cancelled" : safePage;
}

interface RenderStateSnapshot {
  file: File;
  pageNumber: number;
  phase: "ready" | "error";
  errorMessage?: string;
}

function resolvePdfPreviewStatus(params: {
  activeFile: File | null;
  isImageFile: boolean;
  targetPageNumber: number;
  pdfRenderState: RenderStateSnapshot | null;
  extractedFile: File | undefined;
}) {
  const { activeFile, isImageFile, targetPageNumber, pdfRenderState, extractedFile } = params;
  const isPdfActive = Boolean(activeFile && !isImageFile);
  const matchesCurrent =
    Boolean(activeFile) &&
    pdfRenderState?.file === activeFile &&
    pdfRenderState.pageNumber === targetPageNumber;
  return {
    extractedPagesReady: isPdfActive && extractedFile === activeFile,
    isCurrentPdfReady: matchesCurrent && pdfRenderState?.phase === "ready",
    renderingPage: isPdfActive && !matchesCurrent,
    pdfRenderError:
      pdfRenderState?.file === activeFile && pdfRenderState.phase === "error"
        ? (pdfRenderState.errorMessage ?? "Scanned PDF preview (Vision / OCR mode)")
        : null,
  };
}

/**
 * Coordinates client-side `pdfjs-dist` text-coordinate extraction and high-DPI
 * canvas rendering using one shared PDF document parse per file, revoking image blob URLs on change.
 */
export function usePdfDocumentPreview({
  activeFile,
  activeSlotKey,
  isImageFile,
  auditResult,
  focusQueries,
  focusPage,
  viewportRef,
  canvasRef,
}: {
  activeFile: File | null;
  activeSlotKey: MandatoryDocKey | null;
  isImageFile: boolean;
  auditResult: AuditRunResult | null;
  focusQueries?: CandidateQuery[] | null;
  focusPage?: number | null;
  viewportRef: RefObject<HTMLDivElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
}) {
  const sharedPdfEntryRef = useRef<{
    file: File;
    promise: Promise<{ doc: PDFDocumentProxy; utilTransform: (m1: number[], m2: number[]) => number[] }>;
    destroy: () => void;
  } | null>(null);

  useEffect(() => {
    if (!activeFile || isImageFile) {
      sharedPdfEntryRef.current?.destroy();
      sharedPdfEntryRef.current = null;
      return;
    }
    return () => {
      if (sharedPdfEntryRef.current?.file === activeFile) {
        sharedPdfEntryRef.current.destroy();
        sharedPdfEntryRef.current = null;
      }
    };
  }, [activeFile, isImageFile]);

  const acquireSharedPdf = useCallback((file: File) => {
    if (sharedPdfEntryRef.current?.file === file) {
      return sharedPdfEntryRef.current.promise;
    }
    sharedPdfEntryRef.current?.destroy();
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
      const doc = await task.promise;
      return { doc, utilTransform: pdfjsLib.Util.transform };
    })();

    sharedPdfEntryRef.current = {
      file,
      promise,
      destroy: () => {
        disposed = true;
        if (loadingTask) void loadingTask.destroy().catch(() => {});
      },
    };
    return promise;
  }, []);
  const [extractedPagesState, setExtractedPagesState] = useState<{
    file: File;
    numPages: number;
    pages: ExtractedPdfPageData[];
  } | null>(null);

  const [pdfRenderState, setPdfRenderState] = useState<RenderStateSnapshot | null>(null);

  const locatedHighlight: LocatedHighlightBox | null = useMemo(() => {
    if (!activeFile || !activeSlotKey || isImageFile || !auditResult) return null;
    if (extractedPagesState?.file !== activeFile) return null;
    const queries =
      focusQueries && focusQueries.length > 0
        ? focusQueries
        : buildCandidateQueriesForDoc(activeSlotKey, auditResult);
    const scopedPages =
      typeof focusPage === "number" && focusPage >= 1
        ? extractedPagesState.pages.filter((p) => p.pageNumber === focusPage)
        : extractedPagesState.pages;
    const pagesToSearch = scopedPages.length > 0 ? scopedPages : extractedPagesState.pages;
    return locateBestTextBoxAcrossPages(pagesToSearch, queries, extractedPagesState.numPages);
  }, [activeFile, activeSlotKey, isImageFile, auditResult, focusQueries, focusPage, extractedPagesState]);

  const targetPageNumber = locatedHighlight?.pageNumber ?? focusPage ?? 1;
  const { extractedPagesReady, isCurrentPdfReady, renderingPage, pdfRenderError } = resolvePdfPreviewStatus({
    activeFile,
    isImageFile,
    targetPageNumber,
    pdfRenderState,
    extractedFile: extractedPagesState?.file,
  });

  const imagePreviewUrl = useMemo(() => {
    if (!activeFile || !isImageFile || typeof URL === "undefined") return null;
    return URL.createObjectURL(activeFile);
  }, [activeFile, isImageFile]);

  useEffect(() => {
    if (!imagePreviewUrl) return;
    return () => URL.revokeObjectURL(imagePreviewUrl);
  }, [imagePreviewUrl]);

  useEffect(() => {
    if (!activeFile || isImageFile) return;
    let cancelled = false;

    const inspectTextLayers = async () => {
      try {
        const { doc: pdfDoc, utilTransform } = await acquireSharedPdf(activeFile);
        if (cancelled) return;

        const containerWidth = viewportRef.current?.clientWidth
          ? Math.max(460, viewportRef.current.clientWidth - 40)
          : 620;
        const extractedPages: ExtractedPdfPageData[] = [];

        for (let p = 1; p <= Math.min(pdfDoc.numPages, 4); p++) {
          const page = await pdfDoc.getPage(p);
          if (cancelled) return;
          const baseViewport = page.getViewport({ scale: 1 });
          const scale = Math.min(2.0, Math.max(1.0, containerWidth / baseViewport.width));
          const viewport = page.getViewport({ scale });
          const textContent = await page.getTextContent({ includeMarkedContent: false });
          if (cancelled) return;

          const lines = buildPdfLineClusters(
            textContent.items as Array<Record<string, unknown>>,
            viewport.transform,
            viewport.scale,
            utilTransform
          );
          extractedPages.push({
            pageNumber: p,
            viewportWidth: viewport.width,
            viewportHeight: viewport.height,
            lines,
            hasTextLayer: lines.length > 0,
          });
        }

        if (!cancelled) {
          setExtractedPagesState({ file: activeFile, numPages: pdfDoc.numPages, pages: extractedPages });
        }
      } catch {
        // Handled cleanly in render pass
      }
    };

    void inspectTextLayers();
    return () => {
      cancelled = true;
    };
  }, [activeFile, isImageFile, viewportRef, acquireSharedPdf]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas) canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    if (!activeFile || isImageFile) return;

    let cancelled = false;
    let activeRenderTask: { cancel: () => void; promise: Promise<unknown> } | null = null;

    const runRender = async () => {
      const targetCanvas = canvasRef.current;
      if (!targetCanvas) return;
      try {
        const { doc: pdfDoc } = await acquireSharedPdf(activeFile);
        if (cancelled) return;
        const outcome = await paintPdfPageToCanvas({
          pdfDoc,
          targetPageNumber,
          targetCanvas,
          viewportRef,
          isCancelled: () => cancelled,
          onTaskCreated: (task) => {
            activeRenderTask = task;
          },
        });
        if (outcome === "no_context" && !cancelled) {
          setPdfRenderState({
            file: activeFile,
            pageNumber: targetPageNumber,
            phase: "error",
            errorMessage: "Preview unavailable — audited via multimodal reader",
          });
        } else if (typeof outcome === "number" && !cancelled) {
          setPdfRenderState({ file: activeFile, pageNumber: outcome, phase: "ready" });
        }
      } catch (err) {
        if (!cancelled && (err instanceof Error ? err.name : "") !== "RenderingCancelledException") {
          setPdfRenderState({
            file: activeFile,
            pageNumber: targetPageNumber,
            phase: "error",
            errorMessage: "Preview unavailable — audited via multimodal reader",
          });
        }
      }
    };

    void runRender();
    return () => {
      cancelled = true;
      try {
        activeRenderTask?.cancel();
      } catch {
        /* ignore */
      }
    };
  }, [activeFile, isImageFile, targetPageNumber, viewportRef, canvasRef, acquireSharedPdf]);

  return {
    locatedHighlight,
    extractedPagesReady,
    isCurrentPdfReady,
    renderingPage,
    pdfRenderError,
    imagePreviewUrl,
  };
}
