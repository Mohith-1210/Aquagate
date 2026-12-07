"use client";

import { useEffect, useMemo, useState, type RefObject } from "react";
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
 * canvas rendering for the active inspection document, revoking image blob URLs on change.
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
      if (activeLoadingTask) void activeLoadingTask.destroy().catch(() => {});
    };
  }, [activeFile, isImageFile, viewportRef]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas) canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    if (!activeFile || isImageFile) return;

    let cancelled = false;
    let activeRenderTask: { cancel: () => void; promise: Promise<unknown> } | null = null;
    let activeLoadingTask: { destroy: () => Promise<void> } | null = null;

    const renderPdfPage = async () => {
      const targetCanvas = canvasRef.current;
      if (!targetCanvas) return;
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

        const safePage = Math.min(Math.max(1, targetPageNumber), pdfDoc.numPages);
        const page = await pdfDoc.getPage(safePage);
        if (cancelled) return;

        const containerWidth = viewportRef.current?.clientWidth
          ? Math.max(460, viewportRef.current.clientWidth - 40)
          : 620;
        const baseViewport = page.getViewport({ scale: 1 });
        const scale = Math.min(2.0, Math.max(1.0, containerWidth / baseViewport.width));
        const viewport = page.getViewport({ scale });
        const dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1.5) : 1.5;
        const ctx = targetCanvas.getContext("2d");
        if (!ctx) return;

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
        activeRenderTask = task;
        await task.promise;
        if (!cancelled) {
          setPdfRenderState({ file: activeFile, pageNumber: safePage, phase: "ready" });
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

    void renderPdfPage();
    return () => {
      cancelled = true;
      try {
        activeRenderTask?.cancel();
      } catch {
        // Ignore cancellation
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
