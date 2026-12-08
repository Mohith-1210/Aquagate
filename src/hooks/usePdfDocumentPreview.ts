"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { buildCandidateQueriesForDoc } from "@/lib/guidance/doc-highlight-queries";
import {
  buildPdfLineClusters,
  locateBestTextBoxAcrossPages,
  type ExtractedPdfPageData,
  type LocatedHighlightBox,
} from "@/lib/extraction/pdf-text-locator";
import type { AuditRunResult, MandatoryDocKey } from "@/types/audit";

/**
 * Coordinates client-side `pdfjs-dist` text-coordinate extraction and high-DPI
 * canvas rendering using one shared PDF document parse per file, revoking image blob URLs on change.
 */
export function usePdfDocumentPreview({
  activeFile,
  activeSlotKey,
  isImageFile,
  auditResult,
  viewportRef,
  canvasRef,
}: {
  activeFile: File | null;
  activeSlotKey: MandatoryDocKey | null;
  isImageFile: boolean;
  auditResult: AuditRunResult | null;
  viewportRef: RefObject<HTMLDivElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
}) {
  const loadedPdfRef = useRef<{ file: File; doc: PDFDocumentProxy } | null>(null);
  const [extractedPagesState, setExtractedPagesState] = useState<{
    file: File;
    numPages: number;
    pages: ExtractedPdfPageData[];
  } | null>(null);

  const [pdfRenderState, setPdfRenderState] = useState<{
    file: File;
    pageNumber: number;
    phase: "ready" | "error";
    errorMessage?: string;
  } | null>(null);

  const locatedHighlight: LocatedHighlightBox | null = useMemo(() => {
    if (!activeFile || !activeSlotKey || isImageFile || !auditResult) return null;
    if (extractedPagesState?.file !== activeFile) return null;
    return locateBestTextBoxAcrossPages(
      extractedPagesState.pages,
      buildCandidateQueriesForDoc(activeSlotKey, auditResult),
      extractedPagesState.numPages
    );
  }, [activeFile, activeSlotKey, isImageFile, auditResult, extractedPagesState]);

  const targetPageNumber = locatedHighlight?.pageNumber ?? 1;
  const isCurrentPdfReady =
    pdfRenderState?.file === activeFile &&
    pdfRenderState.pageNumber === targetPageNumber &&
    pdfRenderState.phase === "ready";
  const renderingPage = Boolean(
    activeFile &&
    !isImageFile &&
    (pdfRenderState?.file !== activeFile || pdfRenderState.pageNumber !== targetPageNumber)
  );
  const pdfRenderError =
    pdfRenderState?.file === activeFile && pdfRenderState.phase === "error"
      ? (pdfRenderState.errorMessage ?? "Scanned PDF preview (Vision / OCR mode)")
      : null;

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
    let activeLoadingTask: { destroy: () => Promise<void> } | null = null;

    const inspectTextLayers = async () => {
      try {
        const pdfjsLib = await import("pdfjs-dist");
        if (cancelled) return;
        pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const buffer = await activeFile.arrayBuffer();
        if (cancelled) return;

        const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
        activeLoadingTask = loadingTask;
        const pdfDoc = await loadingTask.promise;
        if (cancelled) {
          await loadingTask.destroy();
          return;
        }
        loadedPdfRef.current = { file: activeFile, doc: pdfDoc };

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
            pdfjsLib.Util.transform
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
      if (loadedPdfRef.current?.file === activeFile) {
        loadedPdfRef.current = null;
      }
      if (activeLoadingTask) void activeLoadingTask.destroy().catch(() => {});
    };
  }, [activeFile, isImageFile, viewportRef]);

  async function renderPdfCanvasToTarget(params: {
    activeFile: File;
    targetPageNumber: number;
    targetCanvas: HTMLCanvasElement;
    viewportRef: RefObject<HTMLDivElement | null>;
    isCancelled: () => boolean;
    onTaskCreated: (task: { cancel: () => void; promise: Promise<unknown> }) => void;
    onLoadingCreated: (loadingTask: { destroy: () => Promise<void> }) => void;
    onReady: (page: number) => void;
    onContextMissing: () => void;
  }) {
    let pdfDoc = loadedPdfRef.current?.file === params.activeFile ? loadedPdfRef.current.doc : null;
    if (!pdfDoc) {
      const pdfjsLib = await import("pdfjs-dist");
      if (params.isCancelled()) return;
      pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

      const buffer = await params.activeFile.arrayBuffer();
      if (params.isCancelled()) return;

      const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
      params.onLoadingCreated(loadingTask);
      pdfDoc = await loadingTask.promise;
      if (params.isCancelled()) {
        await loadingTask.destroy();
        return;
      }
      loadedPdfRef.current = { file: params.activeFile, doc: pdfDoc };
    }

    const safePage = Math.min(Math.max(1, params.targetPageNumber), pdfDoc.numPages);
    const page = await pdfDoc.getPage(safePage);
    if (params.isCancelled()) return;

    const cw = params.viewportRef.current?.clientWidth;
    const containerWidth = cw ? Math.max(460, cw - 40) : 620;
    const scale = Math.min(2.0, Math.max(1.0, containerWidth / page.getViewport({ scale: 1 }).width));
    const viewport = page.getViewport({ scale });
    const dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1.5) : 1.5;
    const ctx = params.targetCanvas.getContext("2d");
    if (!ctx) {
      params.onContextMissing();
      return;
    }

    params.targetCanvas.width = Math.floor(viewport.width * dpr);
    params.targetCanvas.height = Math.floor(viewport.height * dpr);
    params.targetCanvas.style.width = `${Math.floor(viewport.width)}px`;
    params.targetCanvas.style.height = "auto";
    ctx.clearRect(0, 0, params.targetCanvas.width, params.targetCanvas.height);

    const task = page.render({
      canvasContext: ctx,
      viewport,
      canvas: params.targetCanvas,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
    });
    params.onTaskCreated(task);
    await task.promise;
    if (!params.isCancelled()) params.onReady(safePage);
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas) canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    if (!activeFile || isImageFile) return;

    let cancelled = false;
    let activeRenderTask: { cancel: () => void; promise: Promise<unknown> } | null = null;
    let activeLoadingTask: { destroy: () => Promise<void> } | null = null;

    const runRender = async () => {
      const targetCanvas = canvasRef.current;
      if (!targetCanvas) return;
      try {
        await renderPdfCanvasToTarget({
          activeFile,
          targetPageNumber,
          targetCanvas,
          viewportRef,
          isCancelled: () => cancelled,
          onTaskCreated: (task) => {
            activeRenderTask = task;
          },
          onLoadingCreated: (loader) => {
            activeLoadingTask = loader;
          },
          onReady: (page) => setPdfRenderState({ file: activeFile, pageNumber: page, phase: "ready" }),
          onContextMissing: () => {
            if (!cancelled) {
              setPdfRenderState({
                file: activeFile,
                pageNumber: targetPageNumber,
                phase: "error",
                errorMessage: "Preview unavailable — audited via multimodal reader",
              });
            }
          },
        });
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
      if (activeLoadingTask) void activeLoadingTask.destroy().catch(() => {});
    };
  }, [activeFile, isImageFile, targetPageNumber, viewportRef, canvasRef]);

  return {
    locatedHighlight,
    isCurrentPdfReady,
    renderingPage,
    pdfRenderError,
    imagePreviewUrl,
  };
}
