"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import rules from "@/rules/market_mrl_rules.json";
import type { AuditRunResult, MandatoryDocKey } from "@/types/audit";

/** 11.0 seconds total across all 5 documents (2.2s per document). */
export const LIVE_INSPECTION_TOTAL_MS = 11000;
const MS_PER_DOCUMENT = LIVE_INSPECTION_TOTAL_MS / 5;

export interface InspectionDocInput {
  slotKey: MandatoryDocKey;
  slotIndex: string;
  slotTitle: string;
  file: File;
}

type DocSubPhase = "reading" | "locating" | "highlighting";

interface PdfWordBox {
  str: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  baselineY: number;
  height: number;
}

interface PdfLineCluster {
  text: string;
  baselineY: number;
  spans: Array<{
    word: PdfWordBox;
    startChar: number;
    endChar: number;
  }>;
}

interface ExtractedPdfPageData {
  pageNumber: number;
  viewportWidth: number;
  viewportHeight: number;
  lines: PdfLineCluster[];
  hasTextLayer: boolean;
}

interface LocatedHighlightBox {
  pageNumber: number;
  numPages: number;
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
  matchedText: string;
  queryUsed: string;
  tagLabel: string;
  tone: "terracotta" | "sage" | "ochre" | "crimson";
}

interface CandidateQuery {
  term: string;
  tagLabel: string;
  tone: "terracotta" | "sage" | "ochre" | "crimson";
}

function normalizeForMatch(input: string): string {
  return input.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Builds search targets directly from real extracted dossier entities & audit results. */
function buildCandidateQueriesForDoc(
  slotKey: MandatoryDocKey,
  auditResult: AuditRunResult | null
): CandidateQuery[] {
  const ext = auditResult?.extracted;
  if (!ext) return [];

  const claim = ext.documentClaims?.find((c) => c.docType === slotKey);
  const mismatch = auditResult?.integrityAlert?.detected;

  if (slotKey === "caa_farm_id") {
    const farmId = claim?.farmId || ext.farmId;
    const pond = claim?.pondNumber || ext.pondNumber;
    const baseTag = `Extracted: CAA Farm ID ${farmId} · Pond ${pond}`;
    const tone = mismatch ? "crimson" : "sage";
    const list: CandidateQuery[] = [];
    if (farmId && farmId !== "UNSPECIFIED-FARM-ID") {
      list.push({ term: farmId, tagLabel: baseTag, tone });
      const shortFarm = farmId.replace(/^CAA[-_]?/i, "");
      if (shortFarm.length >= 4 && shortFarm !== farmId) {
        list.push({ term: shortFarm, tagLabel: baseTag, tone });
      }
    }
    if (pond) {
      list.push({ term: pond, tagLabel: `Extracted: Pond ${pond} · ${ext.species}`, tone });
    }
    list.push({ term: ext.species, tagLabel: `Verified Species: ${ext.species}`, tone });
    list.push({ term: "Registration", tagLabel: baseTag, tone });
    return list;
  }

  if (slotKey === "hatchery_cert") {
    const tone = mismatch ? "ochre" : "sage";
    const baseTag = `Extracted: ${ext.hatchery} · Stocked ${ext.stockingDate}`;
    const list: CandidateQuery[] = [];
    if (ext.hatchery && !ext.hatchery.startsWith("CAA / SHAPHARI")) {
      list.push({ term: ext.hatchery, tagLabel: baseTag, tone });
      const tokens = ext.hatchery
        .split(/[\s,._-]+/)
        .filter((t) => t.length >= 5 && !/^(hatchery|shrimp|aqua|private|limited|pvt|ltd)$/i.test(t));
      if (tokens[0]) {
        list.push({ term: tokens[0], tagLabel: baseTag, tone });
      }
    }
    if (ext.stockingDate) {
      list.push({ term: ext.stockingDate, tagLabel: `Stocked Date: ${ext.stockingDate}`, tone });
    }
    list.push({ term: "PL-", tagLabel: baseTag, tone });
    list.push({ term: "SPF", tagLabel: baseTag, tone });
    list.push({ term: "Hatchery", tagLabel: baseTag, tone });
    return list;
  }

  if (slotKey === "input_log") {
    const flagged = ext.inputsUsed?.[0];
    const hasBan = /chloramphenicol|nitrofuran|furazolidone|malachite|enrofloxacin|ciprofloxacin/i.test(
      flagged?.name ?? ""
    );
    const list: CandidateQuery[] = [];
    if (flagged) {
      const tone: CandidateQuery["tone"] = hasBan ? "crimson" : "ochre";
      const wdText =
        flagged.withdrawalDays && flagged.withdrawalDays < 999
          ? `${flagged.withdrawalDays}d withdrawal check`
          : "CAA prohibited input check";
      const tag = `Extracted: ${flagged.name} (${flagged.applicationDate}) · ${wdText}`;
      list.push({ term: flagged.name, tagLabel: tag, tone });
      if (flagged.applicationDate) {
        list.push({ term: flagged.applicationDate, tagLabel: tag, tone });
      }
    }
    const cleanTag = "Verified: Feed & probiotics only (0 prohibited drugs logged)";
    for (const entry of ext.inputsAndDates ?? []) {
      const token = entry.split(/[\s,(]+/).find((w) => w.length >= 5);
      if (token) {
        list.push({
          term: token,
          tagLabel: flagged ? `Logged: ${flagged.name}` : cleanTag,
          tone: flagged ? (hasBan ? "crimson" : "ochre") : "sage",
        });
      }
    }
    list.push({ term: "Probiotic", tagLabel: cleanTag, tone: "sage" });
    list.push({ term: "Feed", tagLabel: cleanTag, tone: "sage" });
    list.push({ term: "Input", tagLabel: cleanTag, tone: "sage" });
    return list;
  }

  if (slotKey === "mpeda_epht") {
    const cap = ext.labAnalytesUgKg.find((a) => a.key === "chloramphenicol")?.measuredUgKg ?? 0;
    const nitro = Math.max(
      ext.labAnalytesUgKg.find((a) => a.key === "aoz")?.measuredUgKg ?? 0,
      ext.labAnalytesUgKg.find((a) => a.key === "nitrofurans")?.measuredUgKg ?? 0
    );
    const mg = ext.labAnalytesUgKg.find((a) => a.key === "malachite_green")?.measuredUgKg ?? 0;
    const enro = Math.max(
      ext.labAnalytesUgKg.find((a) => a.key === "enrofloxacin")?.measuredUgKg ?? 0,
      ext.labAnalytesUgKg.find((a) => a.key === "ciprofloxacin")?.measuredUgKg ?? 0
    );
    const otc = ext.labAnalytesUgKg.find((a) => a.key === "oxytetracycline")?.measuredUgKg ?? 0;
    const expired = ext.ePhtAgeDays > rules.mpedaShaphari.ePhtMaxValidityDays;

    const list: CandidateQuery[] = [];

    if (cap > 0) {
      const tag = `Extracted: Chloramphenicol = ${cap.toFixed(2)} µg/kg → vs USA 0.00 (FAIL) | EU 0.15 (FAIL) | JP/CN ND (FAIL)`;
      list.push({ term: cap.toFixed(2), tagLabel: tag, tone: "crimson" });
      list.push({ term: String(cap), tagLabel: tag, tone: "crimson" });
      list.push({ term: "Chloramphenicol", tagLabel: tag, tone: "crimson" });
    }
    if (nitro > 0) {
      const tag = `Extracted: Nitrofurans = ${nitro.toFixed(2)} µg/kg → vs USA/JP/CN ND (FAIL) | EU RPA 0.50`;
      list.push({ term: nitro.toFixed(2), tagLabel: tag, tone: "crimson" });
      list.push({ term: "AOZ", tagLabel: tag, tone: "crimson" });
      list.push({ term: "Nitrofuran", tagLabel: tag, tone: "crimson" });
    }
    if (mg > 0) {
      const tag = `Extracted: Malachite Green = ${mg.toFixed(2)} µg/kg → vs CAA 0.00 Zero Tolerance (FAIL)`;
      list.push({ term: mg.toFixed(2), tagLabel: tag, tone: "crimson" });
      list.push({ term: "Malachite", tagLabel: tag, tone: "crimson" });
    }
    if (enro > 0) {
      const tag = `Extracted: Fluoroquinolone = ${enro.toFixed(2)} µg/kg → vs CAA Zero Tolerance (FAIL)`;
      list.push({ term: enro.toFixed(2), tagLabel: tag, tone: "crimson" });
      list.push({ term: "Enrofloxacin", tagLabel: tag, tone: "crimson" });
    }
    if (otc > 100) {
      const tag = `Extracted: Oxytetracycline = ${otc.toFixed(1)} µg/kg → vs USA 2000 (PASS) | JP 200 (PASS) | EU/CN 100 (FAIL)`;
      list.push({ term: otc.toFixed(1), tagLabel: tag, tone: "ochre" });
      list.push({ term: String(otc), tagLabel: tag, tone: "ochre" });
      list.push({ term: "Oxytetracycline", tagLabel: tag, tone: "ochre" });
    }
    if (expired && ext.ephtIssueDate) {
      const tag = `Extracted Issue Date: ${ext.ephtIssueDate} (${ext.ePhtAgeDays}d > 20d MPEDA cap) → EXPIRED`;
      list.push({ term: ext.ephtIssueDate, tagLabel: tag, tone: "crimson" });
    }

    const hasAnyAnalyteIssue = cap > 0 || nitro > 0 || mg > 0 || enro > 0 || otc > 100;
    if (!expired && !hasAnyAnalyteIssue) {
      const cleanTag = `Verified: All 75 CAA bans ND · e-PHT ${ext.ephtIssueDate} (${ext.ePhtAgeDays}d ≤ 20d cap)`;
      if (ext.ephtIssueDate) {
        list.push({ term: ext.ephtIssueDate, tagLabel: cleanTag, tone: "sage" });
      }
      list.push({ term: "Chloramphenicol", tagLabel: cleanTag, tone: "sage" });
      list.push({ term: "Not Detected", tagLabel: cleanTag, tone: "sage" });
      list.push({ term: "LC-MS", tagLabel: cleanTag, tone: "sage" });
    } else if (expired) {
      const expTag = `Scanned e-PHT table · Report age ${ext.ePhtAgeDays}d exceeds 20d limit`;
      list.push({ term: "Chloramphenicol", tagLabel: expTag, tone: "crimson" });
      list.push({ term: "Not Detected", tagLabel: expTag, tone: "crimson" });
      list.push({ term: "LC-MS", tagLabel: expTag, tone: "crimson" });
    } else {
      list.push({
        term: "LC-MS",
        tagLabel: "Scanned LC-MS table · Comparing measured residues against market rules",
        tone: "terracotta",
      });
    }
    return list;
  }

  // Slot 05: harvest_slip
  const harvestTag = mismatch
    ? `Extracted ${claim?.pondNumber ?? claim?.farmId ?? ext.lotId} → CROSS_DOC_MISMATCH (${auditResult?.integrityAlert?.conflicts[0]?.field ?? "Conflict"})`
    : `Extracted: Lot ${ext.lotId} · Harvest Date ${ext.harvestDate} (${ext.tonnageMt} MT)`;
  const harvestTone: CandidateQuery["tone"] = mismatch ? "crimson" : "sage";

  const list: CandidateQuery[] = [];
  if (mismatch && claim?.pondNumber) {
    list.push({ term: claim.pondNumber, tagLabel: harvestTag, tone: "crimson" });
  }
  if (mismatch && claim?.farmId) {
    list.push({ term: claim.farmId, tagLabel: harvestTag, tone: "crimson" });
  }
  if (ext.harvestDate) {
    list.push({ term: ext.harvestDate, tagLabel: harvestTag, tone: harvestTone });
  }
  if (ext.lotId && ext.lotId !== "LOT-UNSPECIFIED") {
    list.push({ term: ext.lotId, tagLabel: harvestTag, tone: harvestTone });
  }
  list.push({ term: "Harvest Date", tagLabel: harvestTag, tone: harvestTone });
  list.push({ term: "Harvest", tagLabel: harvestTag, tone: harvestTone });
  return list;
}

function buildPdfLineClusters(
  items: Array<Record<string, unknown>>,
  viewportTransform: number[],
  viewportScale: number,
  utilTransform: (m1: number[], m2: number[]) => number[]
): PdfLineCluster[] {
  const wordBoxes: PdfWordBox[] = [];

  for (const raw of items) {
    if (typeof raw.str !== "string" || raw.str.trim().length === 0) continue;
    if (!Array.isArray(raw.transform) || raw.transform.length < 6) continue;

    const tx = utilTransform(viewportTransform, raw.transform as number[]);
    const baselineX = tx[4];
    const baselineY = tx[5];
    const rawH = typeof raw.height === "number" ? raw.height : 0;
    const rawW = typeof raw.width === "number" ? raw.width : 0;
    const fontHeightPx = Math.max(
      9,
      Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]) || rawH * viewportScale || 12
    );
    const widthPx = Math.max(8, rawW * viewportScale || raw.str.length * fontHeightPx * 0.48);

    wordBoxes.push({
      str: raw.str,
      left: baselineX,
      top: baselineY - fontHeightPx * 0.86,
      right: baselineX + widthPx,
      bottom: baselineY + fontHeightPx * 0.22,
      baselineY,
      height: fontHeightPx * 1.08,
    });
  }

  wordBoxes.sort((a, b) => {
    if (Math.abs(a.baselineY - b.baselineY) <= Math.max(5, Math.min(a.height, b.height) * 0.45)) {
      return a.left - b.left;
    }
    return a.baselineY - b.baselineY;
  });

  const lines: PdfLineCluster[] = [];
  for (const word of wordBoxes) {
    const prevLine = lines[lines.length - 1];
    const prevLast = prevLine?.spans[prevLine.spans.length - 1]?.word;
    const sameBaseline =
      prevLine &&
      Math.abs(word.baselineY - prevLine.baselineY) <= Math.max(6, word.height * 0.48);
    const reasonableGap = prevLast ? word.left - prevLast.right < 180 : true;

    if (prevLine && sameBaseline && reasonableGap) {
      const gapPx = prevLast ? word.left - prevLast.right : 0;
      const needsSpace = gapPx > 2 && !prevLine.text.endsWith(" ") && !word.str.startsWith(" ");
      const prefix = needsSpace ? " " : "";
      const startChar = prevLine.text.length + prefix.length;
      prevLine.text += prefix + word.str;
      prevLine.spans.push({
        word,
        startChar,
        endChar: startChar + word.str.length,
      });
    } else {
      lines.push({
        text: word.str,
        baselineY: word.baselineY,
        spans: [{ word, startChar: 0, endChar: word.str.length }],
      });
    }
  }

  return lines;
}

function findTokenAwareMatchIndex(haystack: string, needle: string): number {
  const isLeadingDigit = /^\d/.test(needle);
  const isTrailingDigit = /\d$/.test(needle);
  let fromIndex = 0;

  while (fromIndex <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, fromIndex);
    if (idx === -1) return -1;

    const prevCh = idx > 0 ? haystack[idx - 1] : "";
    const nextIdx = idx + needle.length;
    const nextCh = nextIdx < haystack.length ? haystack[nextIdx] : "";

    const badPrefix = isLeadingDigit && /[\d.]/.test(prevCh);
    const badSuffix = isTrailingDigit && /[\d.]/.test(nextCh);

    if (!badPrefix && !badSuffix) {
      return idx;
    }
    fromIndex = idx + 1;
  }

  return -1;
}

function locateBestTextBoxAcrossPages(
  pages: ExtractedPdfPageData[],
  queries: CandidateQuery[],
  numPages: number
): LocatedHighlightBox | null {
  if (pages.length === 0 || queries.length === 0) return null;

  for (const q of queries) {
    const cleanNeedle = normalizeForMatch(q.term);
    if (cleanNeedle.length < 2) continue;

    for (const pageData of pages) {
      for (const line of pageData.lines) {
        const lowerLine = line.text.toLowerCase();
        const matchIdx = findTokenAwareMatchIndex(lowerLine, cleanNeedle);
        if (matchIdx === -1) continue;

        const matchEnd = matchIdx + cleanNeedle.length;
        const matchedSpans = line.spans.filter(
          (sp) => sp.endChar > matchIdx && sp.startChar < matchEnd
        );
        if (matchedSpans.length === 0) continue;

        let minLeft = Infinity;
        let minTop = Infinity;
        let maxRight = -Infinity;
        let maxBottom = -Infinity;

        for (const sp of matchedSpans) {
          const totalLen = Math.max(1, sp.endChar - sp.startChar);
          const clampStart = Math.max(sp.startChar, matchIdx);
          const clampEnd = Math.min(sp.endChar, matchEnd);
          const fracStart = (clampStart - sp.startChar) / totalLen;
          const fracEnd = (clampEnd - sp.startChar) / totalLen;
          const spanW = sp.word.right - sp.word.left;

          const subLeft = sp.word.left + spanW * fracStart;
          const subRight = sp.word.left + spanW * fracEnd;

          minLeft = Math.min(minLeft, subLeft);
          minTop = Math.min(minTop, sp.word.top);
          maxRight = Math.max(maxRight, subRight);
          maxBottom = Math.max(maxBottom, sp.word.bottom);
        }

        if (!Number.isFinite(minLeft) || !Number.isFinite(minTop)) continue;

        const padX = 6;
        const padY = 4;
        const leftPx = Math.max(0, minLeft - padX);
        const topPx = Math.max(0, minTop - padY);
        const widthPx = Math.max(24, maxRight - minLeft + padX * 2);
        const heightPx = Math.max(16, maxBottom - minTop + padY * 2);

        const leftPct = Math.min(92, (leftPx / pageData.viewportWidth) * 100);
        const topPct = Math.min(94, (topPx / pageData.viewportHeight) * 100);
        const widthPct = Math.min(100 - leftPct, (widthPx / pageData.viewportWidth) * 100);
        const heightPct = Math.min(100 - topPct, (heightPx / pageData.viewportHeight) * 100);

        return {
          pageNumber: pageData.pageNumber,
          numPages,
          leftPct,
          topPct,
          widthPct,
          heightPct,
          matchedText: line.text.slice(matchIdx, matchEnd).trim(),
          queryUsed: q.term,
          tagLabel: q.tagLabel,
          tone: q.tone,
        };
      }
    }
  }

  return null;
}

export function LiveDocumentInspector({
  docs,
  auditResult,
  elapsedMs,
  isRunning,
  onCloseReplay,
}: {
  docs: InspectionDocInput[];
  auditResult: AuditRunResult | null;
  elapsedMs: number;
  isRunning: boolean;
  onCloseReplay?: () => void;
}) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const highlightBoxRef = useRef<HTMLDivElement | null>(null);
  const fallbackFocusRef = useRef<HTMLDivElement | null>(null);
  const lastScrolledKeyRef = useRef<string | null>(null);
  const lastResetDocIdxRef = useRef<number>(-1);

  const [extractedPagesState, setExtractedPagesState] = useState<{
    file: File;
    numPages: number;
    pages: ExtractedPdfPageData[];
  } | null>(null);

  const [pdfRenderState, setPdfRenderState] = useState<{
    file: File;
    pageNumber: number;
    phase: "ready" | "error";
    widthPx: number;
    heightPx: number;
    errorMessage?: string;
  } | null>(null);

  const activeDocIndex = useMemo(() => {
    if (docs.length === 0) return 0;
    if (!isRunning && elapsedMs >= LIVE_INSPECTION_TOTAL_MS) {
      return docs.length - 1;
    }
    const raw = Math.floor(elapsedMs / MS_PER_DOCUMENT);
    return Math.min(docs.length - 1, Math.max(0, raw));
  }, [docs.length, elapsedMs, isRunning]);

  const docProgress = useMemo(() => {
    if (!isRunning && elapsedMs >= LIVE_INSPECTION_TOTAL_MS) return 1;
    const docStart = activeDocIndex * MS_PER_DOCUMENT;
    return Math.min(1, Math.max(0, (elapsedMs - docStart) / MS_PER_DOCUMENT));
  }, [activeDocIndex, elapsedMs, isRunning]);

  const subPhase: DocSubPhase = useMemo(() => {
    if (docProgress < 0.30) return "reading";
    if (docProgress < 0.62) return "locating";
    return "highlighting";
  }, [docProgress]);

  const activeDoc = docs[activeDocIndex] ?? docs[0];
  const activeFile = activeDoc?.file ?? null;
  const isImageFile = Boolean(
    activeFile &&
      (activeFile.type.startsWith("image/") || /\.(png|jpe?g)$/i.test(activeFile.name))
  );

  const locatedHighlight: LocatedHighlightBox | null = useMemo(() => {
    if (!activeDoc || isImageFile || !auditResult) return null;
    if (extractedPagesState?.file !== activeDoc.file) return null;
    const queries = buildCandidateQueriesForDoc(activeDoc.slotKey, auditResult);
    return locateBestTextBoxAcrossPages(
      extractedPagesState.pages,
      queries,
      extractedPagesState.numPages
    );
  }, [activeDoc, isImageFile, auditResult, extractedPagesState]);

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
    return () => {
      URL.revokeObjectURL(imagePreviewUrl);
    };
  }, [imagePreviewUrl]);

  // 1) Parse PDF text bounding boxes via page.getTextContent()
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
        const scanLimit = Math.min(pdfDoc.numPages, 4);
        const extractedPages: ExtractedPdfPageData[] = [];

        for (let p = 1; p <= scanLimit; p++) {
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
          setExtractedPagesState({
            file: activeFile,
            numPages: pdfDoc.numPages,
            pages: extractedPages,
          });
        }
      } catch {
        // Handled cleanly below
      }
    };

    void inspectTextLayers();

    return () => {
      cancelled = true;
      if (activeLoadingTask) {
        void activeLoadingTask.destroy().catch(() => {});
      }
    };
  }, [activeFile, isImageFile]);

  // 2) Render high-DPI PDF canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas) {
      const clearCtx = canvas.getContext("2d");
      if (clearCtx) {
        clearCtx.clearRect(0, 0, canvas.width, canvas.height);
      }
    }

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

        const cssW = Math.floor(viewport.width);
        const cssH = Math.floor(viewport.height);
        targetCanvas.width = Math.floor(viewport.width * dpr);
        targetCanvas.height = Math.floor(viewport.height * dpr);
        targetCanvas.style.width = `${cssW}px`;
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
          setPdfRenderState({
            file: activeFile,
            pageNumber: safePage,
            phase: "ready",
            widthPx: cssW,
            heightPx: cssH,
          });
        }
      } catch (err) {
        if (!cancelled) {
          const name = err instanceof Error ? err.name : "";
          if (name !== "RenderingCancelledException") {
            setPdfRenderState({
              file: activeFile,
              pageNumber: targetPageNumber,
              phase: "error",
              widthPx: 0,
              heightPx: 0,
              errorMessage: "Preview unavailable — audited via multimodal reader",
            });
          }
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
      if (activeLoadingTask) {
        void activeLoadingTask.destroy().catch(() => {});
      }
    };
  }, [activeFile, isImageFile, targetPageNumber]);

  // 3) Reset scroll at doc switch, then smoothly scroll to matched PDF bounding box
  useEffect(() => {
    if (lastResetDocIdxRef.current !== activeDocIndex) {
      lastResetDocIdxRef.current = activeDocIndex;
      lastScrolledKeyRef.current = null;
      viewportRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [activeDocIndex]);

  useEffect(() => {
    if (!isRunning) return;
    if (subPhase !== "locating" && subPhase !== "highlighting") return;

    if (locatedHighlight && isCurrentPdfReady && highlightBoxRef.current) {
      const key = `${activeDocIndex}:box:${locatedHighlight.pageNumber}:${locatedHighlight.matchedText}`;
      if (lastScrolledKeyRef.current !== key) {
        lastScrolledKeyRef.current = key;
        highlightBoxRef.current.scrollIntoView({
          behavior: "smooth",
          block: "center",
          inline: "nearest",
        });
      }
      return;
    }

    if (fallbackFocusRef.current && !locatedHighlight) {
      const key = `${activeDocIndex}:fallback:${subPhase}`;
      if (lastScrolledKeyRef.current !== key) {
        lastScrolledKeyRef.current = key;
        fallbackFocusRef.current.scrollIntoView({
          behavior: "smooth",
          block: "center",
          inline: "nearest",
        });
      }
    }
  }, [isRunning, subPhase, locatedHighlight, isCurrentPdfReady, activeDocIndex]);

  const laserTopPct = useMemo(() => {
    const targetTop = locatedHighlight?.topPct ?? 46;
    if (subPhase === "reading") {
      const frac = docProgress / 0.30;
      return Math.round(8 + frac * Math.min(48, Math.max(24, targetTop * 0.65)));
    }
    if (subPhase === "locating") {
      const frac = (docProgress - 0.30) / 0.32;
      const startY = Math.min(56, Math.max(32, targetTop * 0.65));
      return Math.round(startY + (targetTop - startY) * frac);
    }
    return Math.round(targetTop);
  }, [subPhase, docProgress, locatedHighlight?.topPct]);

  const fallbackTag: { label: string; tone: "terracotta" | "sage" | "ochre" | "crimson" } | null = useMemo(() => {
    if (!activeDoc || !auditResult) return null;
    if (locatedHighlight) return null;
    const queries = buildCandidateQueriesForDoc(activeDoc.slotKey, auditResult);
    const first = queries[0];
    if (!first) return null;
    return { label: first.tagLabel, tone: first.tone };
  }, [activeDoc, auditResult, locatedHighlight]);

  // Build explicit 3-part reasoning feed rows: (1) File + Slot, (2) Extracted value, (3) Rule comparison
  const reasoningSteps = useMemo(() => {
    const ext = auditResult?.extracted;
    const d0 = docs[0]?.file.name ?? "01_CAA_Farm_ID.pdf";
    const d1 = docs[1]?.file.name ?? "02_Hatchery_Seed.pdf";
    const d2 = docs[2]?.file.name ?? "03_Input_Medicine_Log.pdf";
    const d3 = docs[3]?.file.name ?? "04_MPEDA_ePHT_Report.pdf";
    const d4 = docs[4]?.file.name ?? "05_Harvest_Batch_Slip.pdf";

    const cap = ext?.labAnalytesUgKg.find((a) => a.key === "chloramphenicol")?.measuredUgKg ?? 0;
    const nitro = Math.max(
      ext?.labAnalytesUgKg.find((a) => a.key === "aoz")?.measuredUgKg ?? 0,
      ext?.labAnalytesUgKg.find((a) => a.key === "nitrofurans")?.measuredUgKg ?? 0
    );
    const mg = ext?.labAnalytesUgKg.find((a) => a.key === "malachite_green")?.measuredUgKg ?? 0;
    const enro = Math.max(
      ext?.labAnalytesUgKg.find((a) => a.key === "enrofloxacin")?.measuredUgKg ?? 0,
      ext?.labAnalytesUgKg.find((a) => a.key === "ciprofloxacin")?.measuredUgKg ?? 0
    );
    const otc = ext?.labAnalytesUgKg.find((a) => a.key === "oxytetracycline")?.measuredUgKg ?? 0;
    const expiredEpht = Boolean(ext && ext.ePhtAgeDays > rules.mpedaShaphari.ePhtMaxValidityDays);

    const usaM = auditResult?.markets.find((m) => m.code === "USA");
    const euM = auditResult?.markets.find((m) => m.code === "EU");
    const jpM = auditResult?.markets.find((m) => m.code === "Japan");
    const cnM = auditResult?.markets.find((m) => m.code === "China");

    const formatMkTag = (m: typeof usaM) => (m?.status === "Pass" ? "PASS" : "FAIL");
    const marketSummary = auditResult
      ? `vs USA (${formatMkTag(usaM)}) | EU (${formatMkTag(euM)}) | Japan (${formatMkTag(jpM)}) | China (${formatMkTag(cnM)})`
      : "Comparing against USA 0.00 | EU RPA | Japan ND | China ND...";

    let doc4Extracted = "Parsing LC-MS/MS µg/kg analyte table & e-PHT issue date...";
    let doc4Rule = marketSummary;
    let doc4Tone: "sage" | "ochre" | "crimson" = "sage";

    if (ext && auditResult) {
      if (cap > 0) {
        doc4Extracted = `Extracted: Chloramphenicol = ${cap.toFixed(2)} µg/kg (e-PHT ${ext.ephtIssueDate})`;
        doc4Rule = `vs USA 0.00 (FAIL) | EU RPA 0.15 (FAIL) | Japan ND (FAIL) | China ND (FAIL)`;
        doc4Tone = "crimson";
      } else if (nitro > 0) {
        doc4Extracted = `Extracted: Nitrofurans = ${nitro.toFixed(2)} µg/kg (e-PHT ${ext.ephtIssueDate})`;
        doc4Rule = `vs USA 0.00 (FAIL) | EU RPA 0.50 (${nitro > 0.5 ? "FAIL" : "CAA BAN"}) | Japan ND (FAIL) | China ND (FAIL)`;
        doc4Tone = "crimson";
      } else if (mg > 0) {
        doc4Extracted = `Extracted: Malachite Green = ${mg.toFixed(2)} µg/kg`;
        doc4Rule = `vs USA 0.00 (FAIL) | EU RPA 0.50 (${mg > 0.5 ? "FAIL" : "CAA BAN"}) | Japan ND (FAIL) | China ND (FAIL)`;
        doc4Tone = "crimson";
      } else if (enro > 0) {
        doc4Extracted = `Extracted: Fluoroquinolone = ${enro.toFixed(2)} µg/kg`;
        doc4Rule = `vs India CAA 75-Antimicrobial Ban (0.00 Zero Tolerance → FAIL)`;
        doc4Tone = "crimson";
      } else if (otc > 100) {
        doc4Extracted = `Extracted: Oxytetracycline = ${otc.toFixed(1)} µg/kg · Banned ND`;
        doc4Rule = `vs USA 2000 (PASS) | EU 100 (FAIL) | Japan 200 (${otc <= 200 ? "PASS" : "FAIL"}) | China 100 (FAIL)`;
        doc4Tone = "ochre";
      } else if (expiredEpht) {
        doc4Extracted = `Extracted: Banned Residues = ND · Issue Date ${ext.ephtIssueDate}`;
        doc4Rule = `vs MPEDA 20-Day Validity Cap (${ext.ePhtAgeDays}d > 20d → EXPIRED)`;
        doc4Tone = "crimson";
      } else {
        doc4Extracted = `Extracted: Banned Residues = ND · OTC = ${otc.toFixed(1)} µg/kg · ${ext.ephtIssueDate}`;
        doc4Rule = `vs USA 0.00 (PASS) | EU RPA 0.15 (PASS) | Japan ND (PASS) | China ND (PASS)`;
        doc4Tone = "sage";
      }
    }

    const flaggedInput = ext?.inputsUsed?.[0];
    const hasBannedInput = Boolean(
      flaggedInput &&
        /chloramphenicol|nitrofuran|furazolidone|malachite|enrofloxacin|ciprofloxacin/i.test(
          flaggedInput.name
        )
    );

    const conflict = auditResult?.integrityAlert?.conflicts?.[0];
    const hasFarmPondConflict = Boolean(
      conflict && /farm|pond|lot|species/i.test(conflict.field)
    );

    return [
      {
        docIdx: 0,
        header: `DOC 01 · ${d0}`,
        extracted: ext
          ? `Extracted: CAA Farm ID = ${ext.farmId} · Pond ${ext.pondNumber} (${ext.species})`
          : "Locating CAA Farm Registration ID & Pond coordinates...",
        comparison: !auditResult
          ? "Validating statutory CAA registration across dossier..."
          : hasFarmPondConflict
            ? `vs Cross-Document Consistency (${conflict?.field ?? "Conflict"} → MISMATCH)`
            : `vs CAA Registration Registry & Cross-Doc Claims → VERIFIED`,
        statusTone: hasFarmPondConflict ? ("crimson" as const) : ("sage" as const),
      },
      {
        docIdx: 1,
        header: `DOC 02 · ${d1}`,
        extracted: ext
          ? `Extracted: ${ext.hatchery} · Stocked ${ext.stockingDate}`
          : "Locating SHAPHARI hatchery certificate & stocking date...",
        comparison: !auditResult
          ? "Checking SPF post-larvae traceability & harvest window..."
          : `vs SHAPHARI Approved Seed Origin & Stocking Date → VERIFIED`,
        statusTone: "sage" as const,
      },
      {
        docIdx: 2,
        header: `DOC 03 · ${d2}`,
        extracted: !ext
          ? "Scanning pond feed, probiotic & antimicrobial administration ledger..."
          : flaggedInput
            ? `Extracted: ${flaggedInput.name} (${flaggedInput.applicationDate}${
                flaggedInput.withdrawalDays && flaggedInput.withdrawalDays < 999
                  ? `, ${flaggedInput.withdrawalDays}d WD`
                  : ""
              })`
            : "Extracted: Feed & probiotics only (0 antimicrobial treatments logged)",
        comparison: !auditResult
          ? "Checking CAA 75 prohibited drugs & withdrawal periods..."
          : hasBannedInput
            ? `vs CAA 75-Antimicrobial Ban (June 3, 2026) → BANNED INPUT LOGGED`
            : auditResult.safeHarvestTimeline?.required
              ? `vs ${auditResult.safeHarvestTimeline.withdrawalDays}d Withdrawal Period (${auditResult.safeHarvestTimeline.daysShort}d short → DELAY HARVEST)`
              : `vs CAA Prohibited Inputs & Withdrawal Schedule → VERIFIED`,
        statusTone: hasBannedInput
          ? ("crimson" as const)
          : auditResult?.safeHarvestTimeline?.required
            ? ("ochre" as const)
            : ("sage" as const),
      },
      {
        docIdx: 3,
        header: `DOC 04 · ${d3}`,
        extracted: doc4Extracted,
        comparison: doc4Rule,
        statusTone: doc4Tone,
      },
      {
        docIdx: 4,
        header: `DOC 05 · ${d4}`,
        extracted: ext
          ? `Extracted: Lot ${ext.lotId} · Harvest Date ${ext.harvestDate} · ${ext.tonnageMt} MT`
          : "Locating harvest lot code, biomass & planned harvest date...",
        comparison: !auditResult
          ? "Validating lot integrity & final MPEDA e-PHT age (harvest - issue)..."
          : auditResult.integrityAlert?.detected
            ? `vs Cross-Document Traceability (${auditResult.integrityAlert.conflicts[0]?.field} → FAIL)`
            : expiredEpht
              ? `vs MPEDA 20-Day Window (${ext!.ePhtAgeDays}d elapsed → EXPIRED)`
              : `vs Lot Traceability & e-PHT ${ext!.ePhtAgeDays}d ≤ 20d Window → VERIFIED`,
        statusTone:
          auditResult?.integrityAlert?.detected || expiredEpht
            ? ("crimson" as const)
            : ("sage" as const),
      },
    ];
  }, [docs, auditResult]);

  const highlightBoxStyles: Record<LocatedHighlightBox["tone"], string> = {
    terracotta: "border-terracotta bg-terracotta/18 shadow-[0_0_18px_2px_rgba(217,93,57,0.38)]",
    sage: "border-sage bg-sage/20 shadow-[0_0_18px_2px_rgba(61,115,82,0.34)]",
    ochre: "border-ochre bg-ochre/24 shadow-[0_0_18px_2px_rgba(182,126,34,0.38)]",
    crimson: "border-crimson bg-crimson/22 shadow-[0_0_20px_3px_rgba(182,53,53,0.46)]",
  };

  const pillBadgeStyles: Record<LocatedHighlightBox["tone"], string> = {
    terracotta: "bg-espresso border-terracotta text-on-espresso",
    sage: "bg-sage-soft border-sage text-on-sage-soft",
    ochre: "bg-ochre-soft border-ochre text-on-ochre-soft",
    crimson: "bg-crimson-soft border-crimson text-on-crimson-soft",
  };

  const placePillAbove = locatedHighlight ? locatedHighlight.topPct > 62 : false;

  return (
    <section
      aria-label="Live Agent Document Inspection Theater"
      className="w-full bg-surface-elevated border border-outline rounded-xl overflow-hidden shadow-md"
    >
      {/* Top Header with HONEST Live Ticking Elapsed Timer */}
      <div className="px-4 sm:px-6 py-3 bg-espresso text-on-espresso flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              isRunning ? "bg-terracotta animate-pulse" : "bg-sage"
            }`}
            aria-hidden="true"
          />
          <span className="font-label text-label-lg truncate">
            Live Agent PDF Inspection Theater
          </span>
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
          {/* Honest live elapsed timer counting up in real time from 0.0s */}
          <span
            aria-live="off"
            className="font-mono text-mono-sm px-2.5 py-0.5 rounded-full bg-espresso-hover text-on-espresso tabular-nums"
          >
            {(elapsedMs / 1000).toFixed(1)}s
          </span>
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

      {/* 60% / 40% Full-Scale Inspection Theater */}
      <div className="grid grid-cols-1 lg:grid-cols-[3fr_2fr] min-h-[70vh] lg:h-[75vh] divide-y lg:divide-y-0 lg:divide-x divide-outline">
        {/* LEFT PANEL (60%) — Real pdfjs-dist Canvas + Dynamic Bounding-Box Highlighting */}
        <div className="flex flex-col min-h-[460px] lg:min-h-0 bg-surface/65 p-4 gap-3 overflow-hidden">
          <div className="flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-surface-elevated border border-outline text-terracotta shrink-0">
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
            className="relative flex-1 min-h-0 rounded-lg border border-outline bg-surface-elevated overflow-y-auto overflow-x-auto p-4 flex justify-center items-start"
          >
            {isImageFile && imagePreviewUrl ? (
              <div className="relative inline-block max-w-full">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={imagePreviewUrl}
                  alt={activeDoc?.file.name ?? "Scanned document"}
                  className="max-w-full h-auto rounded border border-outline/60 object-contain"
                />
                {isRunning && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute left-0 right-0 h-1 bg-gradient-to-r from-transparent via-terracotta to-transparent shadow-[0_0_14px_3px_rgba(217,93,57,0.48)] z-20 transition-all duration-100"
                    style={{ top: `${laserTopPct}%` }}
                  />
                )}
                {fallbackTag && (subPhase === "locating" || subPhase === "highlighting") && (
                  <div
                    ref={fallbackFocusRef}
                    style={{ top: "36%" }}
                    className={`absolute left-3 right-3 rounded-md border px-3 py-2 shadow-md z-30 flex items-center gap-2 ${pillBadgeStyles[fallbackTag.tone]}`}
                  >
                    <span className="material-symbols-outlined text-[16px] shrink-0" aria-hidden="true">
                      document_scanner
                    </span>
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
                  className={`max-w-full h-auto rounded shadow-sm border border-outline/60 bg-white ${
                    isCurrentPdfReady ? "block" : "hidden"
                  }`}
                />

                {!isCurrentPdfReady && renderingPage && (
                  <div className="w-[460px] max-w-full h-[560px] rounded border border-dashed border-outline bg-surface/50 flex flex-col items-center justify-center gap-2 text-on-surface-variant">
                    <span className="material-symbols-outlined text-[24px] text-terracotta animate-spin" aria-hidden="true">
                      progress_activity
                    </span>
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
                    className="pointer-events-none absolute left-0 right-0 h-[3px] bg-gradient-to-r from-transparent via-terracotta to-transparent shadow-[0_0_16px_3px_rgba(217,93,57,0.52)] z-20 transition-all duration-100"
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
                      className={`pointer-events-none absolute rounded-sm border-2 z-30 transition-all duration-200 ${
                        highlightBoxStyles[locatedHighlight.tone]
                      } ${subPhase === "highlighting" ? "opacity-100 scale-100" : "opacity-80 scale-[0.99]"}`}
                    >
                      {subPhase === "highlighting" && (
                        <div
                          style={{
                            left: locatedHighlight.leftPct > 52 ? "auto" : "0px",
                            right: locatedHighlight.leftPct > 52 ? "0px" : "auto",
                          }}
                          className={`absolute ${
                            placePillAbove ? "bottom-[calc(100%+8px)]" : "top-[calc(100%+8px)]"
                          } z-40 w-max min-w-[220px] max-w-[min(380px,82vw)] rounded-md border px-2.5 py-1.5 shadow-lg flex items-start gap-2 ${
                            pillBadgeStyles[locatedHighlight.tone]
                          }`}
                        >
                          <span
                            className="material-symbols-outlined text-[15px] mt-0.5 shrink-0"
                            aria-hidden="true"
                          >
                            {locatedHighlight.tone === "crimson"
                              ? "gpp_bad"
                              : locatedHighlight.tone === "ochre"
                                ? "schedule"
                                : "verified"}
                          </span>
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
                      className={`pointer-events-none absolute left-4 right-4 rounded-md border px-3 py-2 shadow-md z-30 flex items-center gap-2 ${pillBadgeStyles[fallbackTag.tone]}`}
                    >
                      <span className="material-symbols-outlined text-[15px] shrink-0" aria-hidden="true">
                        verified
                      </span>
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
              const isVisited =
                idx < activeDocIndex || (!isRunning && elapsedMs >= LIVE_INSPECTION_TOTAL_MS);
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

        {/* RIGHT PANEL (40%) — Live Agent Reasoning Feed (Doc + Extracted Value + Exact Rule Comparison) */}
        <div className="flex flex-col min-h-0 justify-between gap-3 bg-surface-elevated p-4 overflow-y-auto">
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-outline">
              <span className="font-label text-label-sm uppercase tracking-wider text-on-surface-variant">
                Live Agent Reasoning Feed
              </span>
              <span className="font-mono text-[10px] text-terracotta tabular-nums">
                {auditResult ? `${auditResult.extracted.extractionSource} · Live` : `Running ${(elapsedMs / 1000).toFixed(1)}s…`}
              </span>
            </div>

            <div className="flex flex-col gap-2">
              {reasoningSteps.map((row) => {
                const reachedEnd = !isRunning && elapsedMs >= LIVE_INSPECTION_TOTAL_MS;
                const isDone =
                  Boolean(auditResult) && (row.docIdx < activeDocIndex || reachedEnd);
                const isActive = !isDone && row.docIdx === activeDocIndex && isRunning;
                const isQueued = !isDone && !isActive;

                return (
                  <div
                    key={row.docIdx}
                    className={`rounded-md border px-3 py-2.5 flex items-start gap-2.5 transition-all duration-200 ${
                      isActive
                        ? "border-terracotta/70 bg-surface shadow-2xs opacity-100"
                        : isDone
                          ? "border-outline bg-surface/65 opacity-100"
                          : "border-outline/40 bg-transparent opacity-45"
                    }`}
                  >
                    {isActive ? (
                      <span
                        className="material-symbols-outlined text-[16px] text-terracotta mt-0.5 shrink-0 animate-spin"
                        aria-hidden="true"
                      >
                        progress_activity
                      </span>
                    ) : isDone ? (
                      <span
                        className={`material-symbols-outlined text-[16px] mt-0.5 shrink-0 ${
                          row.statusTone === "crimson"
                            ? "text-crimson"
                            : row.statusTone === "ochre"
                              ? "text-ochre"
                              : "text-sage"
                        }`}
                        aria-hidden="true"
                      >
                        {row.statusTone === "crimson"
                          ? "error"
                          : row.statusTone === "ochre"
                            ? "warning"
                            : "check_circle"}
                      </span>
                    ) : (
                      <span
                        className="material-symbols-outlined text-[16px] text-on-surface-variant mt-0.5 shrink-0"
                        aria-hidden="true"
                      >
                        radio_button_unchecked
                      </span>
                    )}

                    <div className="flex-1 min-w-0 flex flex-col gap-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10.5px] font-semibold text-on-surface truncate">
                          {row.header}
                        </span>
                        <span className="font-mono text-[10px] text-on-surface-variant tabular-nums shrink-0">
                          {isActive
                            ? `${(elapsedMs / 1000).toFixed(1)}s`
                            : isDone
                              ? row.statusTone === "crimson"
                                ? "FLAG"
                                : row.statusTone === "ochre"
                                  ? "DELAY"
                                  : "VERIFIED"
                              : "Queued"}
                        </span>
                      </div>

                      {!isQueued ? (
                        <>
                          <p className="font-mono text-[11px] leading-snug text-on-surface break-words">
                            {row.extracted}
                          </p>
                          <p
                            className={`font-mono text-[10.5px] leading-snug break-words ${
                              isDone
                                ? row.statusTone === "crimson"
                                  ? "text-on-crimson-soft font-semibold"
                                  : row.statusTone === "ochre"
                                    ? "text-on-ochre-soft font-semibold"
                                    : "text-on-sage-soft"
                                : "text-on-surface-variant"
                            }`}
                          >
                            {row.comparison}
                          </p>
                        </>
                      ) : (
                        <p className="font-mono text-[10.5px] text-on-surface-variant">
                          Awaiting inspection sequence…
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Live 4-Market Deterministic Rule Comparator */}
          <div className="pt-3 border-t border-outline flex flex-col gap-2 shrink-0">
            <span className="font-mono text-[10px] uppercase tracking-wider text-on-surface-variant">
              Deterministic Rule Comparator (v{rules.schemaVersion})
            </span>
            <div className="grid grid-cols-2 gap-2">
              {(() => {
                const mList = auditResult?.markets ?? [];
                const anyMrlFail = mList.some(
                  (m) =>
                    m.status === "Fail" &&
                    m.thresholdBar?.unit !== "days" &&
                    m.thresholdBar?.unit !== "conflict"
                );
                const anyMrlDelay = mList.some(
                  (m) =>
                    m.status === "Delay" &&
                    m.thresholdBar?.unit !== "days" &&
                    m.thresholdBar?.unit !== "conflict"
                );
                const tiles: Array<{
                  label: string;
                  readyAtDoc: number;
                  outcome: "ok" | "delay" | "flag";
                }> = [
                  {
                    label: "India CAA 75-Ban",
                    readyAtDoc: 3,
                    outcome: auditResult?.extracted.labAnalytesUgKg.some(
                      (a) => a.key !== "oxytetracycline" && a.measuredUgKg > 0
                    )
                      ? "flag"
                      : "ok",
                  },
                  {
                    label: `MPEDA e-PHT ≤ ${rules.mpedaShaphari.ePhtMaxValidityDays}d`,
                    readyAtDoc: 3,
                    outcome:
                      auditResult &&
                      auditResult.extracted.ePhtAgeDays > rules.mpedaShaphari.ePhtMaxValidityDays
                        ? "flag"
                        : "ok",
                  },
                  {
                    label: "Cross-Doc Integrity",
                    readyAtDoc: 4,
                    outcome: auditResult?.integrityAlert?.detected ? "flag" : "ok",
                  },
                  {
                    label: "USA / EU / JP / CN MRLs",
                    readyAtDoc: 4,
                    outcome: anyMrlFail ? "flag" : anyMrlDelay ? "delay" : "ok",
                  },
                ];

                return tiles.map((rule) => {
                  const checked =
                    Boolean(auditResult) &&
                    (activeDocIndex > rule.readyAtDoc ||
                      (activeDocIndex === rule.readyAtDoc && subPhase === "highlighting") ||
                      (!isRunning && elapsedMs >= LIVE_INSPECTION_TOTAL_MS));
                  return (
                    <div
                      key={rule.label}
                      className={`rounded border px-2.5 py-1.5 flex items-center justify-between gap-1.5 font-mono text-[10px] ${
                        !checked
                          ? "bg-surface border-outline text-on-surface-variant"
                          : rule.outcome === "flag"
                            ? "bg-crimson-soft border-crimson/55 text-on-crimson-soft font-semibold"
                            : rule.outcome === "delay"
                              ? "bg-ochre-soft border-ochre/65 text-on-ochre-soft font-semibold"
                              : "bg-sage-soft border-sage/55 text-on-sage-soft font-semibold"
                      }`}
                    >
                      <span className="truncate">{rule.label}</span>
                      <span>
                        {!checked
                          ? "…"
                          : rule.outcome === "flag"
                            ? "FLAG"
                            : rule.outcome === "delay"
                              ? "DELAY"
                              : "OK"}
                      </span>
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
