import { formatDateHuman, formatTonnageMt } from "@/lib/guidance/qm-guidance";
import { sanitizePdfFilename, sanitizePdfText, type PdfRenderContext } from "@/lib/report/report-pdf-helpers";
import {
  PDF_BADGE_TONES,
  PDF_CARD_TONES,
  PDF_RGB,
  drawStyledCardRect,
  splitPdfLines,
} from "@/lib/report/report-pdf-theme";
import type { AuditRunResult } from "@/types/audit";

type BannerItem = { text: string; kind: "header" | "spacer" | "summary"; h: number };

function renderTopBarHeader(ctx: PdfRenderContext, audit: AuditRunResult, verdictLabel: string): void {
  const { doc, pageWidth, margin, paintWarmCanvas } = ctx;
  paintWarmCanvas();
  doc.setFillColor(...PDF_RGB.headerFill);
  doc.rect(0, 0, pageWidth, 30, "F");

  const badgeColors = PDF_BADGE_TONES[audit.tone];
  const badgeW = 54;
  const badgeX = pageWidth - margin - badgeW;
  doc.setFillColor(...badgeColors.bg);
  doc.roundedRect(badgeX, 6, badgeW, 8.5, 2, 2, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.4);
  doc.setTextColor(...badgeColors.fg);
  doc.text(sanitizePdfText(verdictLabel), badgeX + badgeW / 2, 11.4, { align: "center" });

  doc.setTextColor(...PDF_RGB.surfaceCream);
  doc.setFont("times", "normal");
  doc.setFontSize(15.5);
  const titleLines = splitPdfLines(
    doc,
    "AquaGate · Pre-Harvest Compliance Certificate",
    Math.min(122, badgeX - margin - 6)
  );
  doc.text(titleLines, margin, 12);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.8);
  doc.setTextColor(...PDF_RGB.borderSand);
  doc.text("MPEDA / CAA / MULTI-MARKET EXPORT COMPLIANCE DOSSIER", margin, 22.5);
  doc.setFont("courier", "normal");
  doc.setFontSize(7.6);
  doc.text(sanitizePdfText(audit.timestamp), pageWidth - margin, 22.5, { align: "right" });
}

function resolveHarvestLabel(audit: AuditRunResult): string {
  const { harvestDateVerified, harvestDate } = audit.extracted;
  if (harvestDateVerified === false) return "Unverified";
  return harvestDateVerified === undefined && harvestDate
    ? `${formatDateHuman(harvestDate)} (Legacy)`
    : formatDateHuman(harvestDate);
}

function renderWrappedFilesList(ctx: PdfRenderContext, filesLines: string[]): void {
  const { doc, margin, contentWidth, boxLeftPad, maxBodyBottomY, ensureSpace } = ctx;
  let fileLineIdx = 0;
  while (fileLineIdx < filesLines.length) {
    ensureSpace(12);
    const maxLinesHere = Math.max(1, Math.floor((maxBodyBottomY - ctx.getY() - 6) / 3.8));
    const slice = filesLines.slice(fileLineIdx, fileLineIdx + maxLinesHere);
    const sliceH = slice.length * 3.8 + 6;
    drawStyledCardRect(doc, { x: margin, y: ctx.getY(), w: contentWidth, h: sliceH });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(...PDF_RGB.textMuted);
    doc.text(slice, margin + boxLeftPad, ctx.getY() + 5);
    ctx.addY(sliceH + 4);
    fileLineIdx += slice.length;
  }
}

function renderMetadataSummaryBox(ctx: PdfRenderContext, audit: AuditRunResult): void {
  const { doc, margin, contentWidth, boxLeftPad, boxInnerWidth, maxBodyBottomY } = ctx;
  ctx.setY(35);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  const filesLabel =
    sanitizePdfText(`Audited Records (${audit.files.length}): `) +
    audit.files.map((f, idx) => `[${idx + 1}] "${sanitizePdfFilename(f)}"`).join(", ");
  const filesLines = splitPdfLines(doc, filesLabel, boxInnerWidth);

  const metaCols = [
    { label: "LOT ID", val: audit.lotId, x: margin + boxLeftPad, maxW: 36 },
    { label: "MPEDA / CAA FARM ID", val: audit.farmId, x: margin + boxLeftPad + 39, maxW: 45 },
    {
      label: "POND / SPECIES",
      val: `${audit.extracted.pondNumber} · ${audit.extracted.species.split(" ").pop() ?? "vannamei"}`,
      x: margin + boxLeftPad + 87,
      maxW: 39,
    },
    {
      label: "QUANTITY",
      val: formatTonnageMt(audit.extracted.tonnageMt, audit.extracted.tonnageVerified),
      x: margin + boxLeftPad + 129,
      maxW: 20,
    },
    { label: "HARVEST DATE", val: resolveHarvestLabel(audit), x: margin + boxLeftPad + 151, maxW: 23 },
  ];

  doc.setFont("courier", "bold");
  doc.setFontSize(8.2);
  const wrappedMetaCols = metaCols.map((col) => ({
    ...col,
    valLines: splitPdfLines(doc, sanitizePdfText(String(col.val)), col.maxW),
  }));
  const metaRowBottom = 10.2 + Math.max(1, ...wrappedMetaCols.map((c) => c.valLines.length)) * 3.8 + 1.8;
  const metaH = metaRowBottom + filesLines.length * 3.8 + 3;

  const drawMetaCols = (cardH: number) => {
    drawStyledCardRect(doc, { x: margin, y: ctx.getY(), w: contentWidth, h: cardH });
    for (const col of wrappedMetaCols) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.6);
      doc.setTextColor(...PDF_RGB.textMuted);
      doc.text(col.label, col.x, ctx.getY() + 6);
      doc.setFont("courier", "bold");
      doc.setFontSize(8.2);
      doc.setTextColor(...PDF_RGB.textPrimary);
      doc.text(col.valLines, col.x, ctx.getY() + 11.4);
    }
  };

  if (ctx.getY() + metaH <= maxBodyBottomY) {
    drawMetaCols(metaH);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(...PDF_RGB.textMuted);
    doc.text(filesLines, margin + boxLeftPad, ctx.getY() + metaRowBottom + 2);
    ctx.addY(metaH + 5);
  } else {
    drawMetaCols(metaRowBottom + 2);
    ctx.addY(metaRowBottom + 6);
    renderWrappedFilesList(ctx, filesLines);
  }
}

function drawSlicedBannerPage(params: {
  ctx: PdfRenderContext;
  slice: BannerItem[];
  sliceH: number;
  topPad: number;
  bannerTone: (typeof PDF_CARD_TONES)[AuditRunResult["tone"]];
}): void {
  const { ctx, slice, sliceH, topPad, bannerTone } = params;
  const { doc, margin, contentWidth, boxLeftPad } = ctx;
  drawStyledCardRect(
    doc,
    { x: margin, y: ctx.getY(), w: contentWidth, h: sliceH },
    bannerTone.bg,
    bannerTone.border
  );
  let lineY = ctx.getY() + topPad;
  for (const item of slice) {
    if (item.kind !== "spacer") {
      doc.setFont("helvetica", item.kind === "header" ? "bold" : "normal");
      doc.setFontSize(item.kind === "header" ? 9.2 : 8.2);
      doc.setTextColor(...bannerTone.text);
      doc.text(item.text, margin + boxLeftPad, lineY);
    }
    lineY += item.h;
  }
}

function takeNextBannerSlice(bannerItems: BannerItem[], startIdx: number, availHeight: number) {
  let idx = startIdx;
  const slice: BannerItem[] = [];
  let usedH = 0;

  while (idx < bannerItems.length) {
    const nextItem = bannerItems.at(idx);
    if (!nextItem) break;
    if (nextItem.kind === "spacer" && slice.length === 0) {
      idx++;
      continue;
    }
    if (slice.length > 0 && usedH + nextItem.h > availHeight) break;
    slice.push(nextItem);
    usedH += nextItem.h;
    idx++;
  }
  while (slice.length > 0 && slice.at(-1)?.kind === "spacer") {
    usedH -= slice.pop()?.h ?? 0;
  }
  return { slice, usedH, nextIdx: idx };
}

function renderMultiPageBanner(
  ctx: PdfRenderContext,
  bannerItems: BannerItem[],
  headerLineCount: number,
  bannerTone: (typeof PDF_CARD_TONES)[AuditRunResult["tone"]]
): void {
  const { maxBodyBottomY, ensureSpace } = ctx;
  ensureSpace(6.5 + (headerLineCount <= 4 ? headerLineCount * 4.4 + 9.0 : 14.0) + 4.0);
  let itemIdx = 0;
  let isFirstSlice = true;

  while (itemIdx < bannerItems.length) {
    const isHeaderTop = isFirstSlice && bannerItems.at(itemIdx)?.kind === "header";
    const topPad = isHeaderTop ? 6.5 : 5.5;
    const availHeight = maxBodyBottomY - ctx.getY() - topPad - 4.0;
    const { slice, usedH, nextIdx } = takeNextBannerSlice(bannerItems, itemIdx, availHeight);
    itemIdx = nextIdx;

    const sliceH = topPad + usedH + 4.0;
    drawSlicedBannerPage({ ctx, slice, sliceH, topPad, bannerTone });
    isFirstSlice = false;
    ctx.addY(sliceH);
    if (itemIdx < bannerItems.length) ensureSpace(maxBodyBottomY + 1);
  }
  ctx.addY(6.5);
}

/** Renders top header banner + metadata card + color-toned verdict summary box cleanly across page boundaries. */
export function renderPdfHeaderMetadataAndBanner(
  ctx: PdfRenderContext,
  audit: AuditRunResult,
  verdictLabel: string
): void {
  const { doc, margin, contentWidth, boxLeftPad, boxInnerWidth, maxBodyBottomY } = ctx;
  renderTopBarHeader(ctx, audit, verdictLabel);
  renderMetadataSummaryBox(ctx, audit);

  const bannerTone = PDF_CARD_TONES[audit.tone];
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.2);
  const headerLines = splitPdfLines(doc, sanitizePdfText(audit.header), boxInnerWidth);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.2);
  const summaryLines = splitPdfLines(doc, sanitizePdfText(audit.summary), boxInnerWidth);

  const bannerItems: BannerItem[] = [
    ...headerLines.map((text) => ({ text, kind: "header" as const, h: 4.4 })),
    ...(headerLines.length > 0 && summaryLines.length > 0
      ? [{ text: "", kind: "spacer" as const, h: 1.0 }]
      : []),
    ...summaryLines.map((text) => ({ text, kind: "summary" as const, h: 4.0 })),
  ];
  const bannerH = 6.5 + bannerItems.reduce((sum, it) => sum + it.h, 0) + 3.5;

  if (ctx.getY() + bannerH <= maxBodyBottomY) {
    drawStyledCardRect(
      doc,
      { x: margin, y: ctx.getY(), w: contentWidth, h: bannerH },
      bannerTone.bg,
      bannerTone.border
    );
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.2);
    doc.setTextColor(...bannerTone.text);
    doc.text(headerLines, margin + boxLeftPad, ctx.getY() + 6.5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.2);
    doc.text(summaryLines, margin + boxLeftPad, ctx.getY() + 6.5 + headerLines.length * 4.4 + 1);
    ctx.addY(bannerH + 6.5);
    return;
  }
  renderMultiPageBanner(ctx, bannerItems, headerLines.length, bannerTone);
}
