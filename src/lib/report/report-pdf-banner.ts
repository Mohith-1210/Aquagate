import { formatDateHuman, formatTonnageMt } from "@/lib/guidance/qm-guidance";
import { sanitizePdfFilename, sanitizePdfText, type PdfRenderContext } from "@/lib/report/report-pdf-helpers";
import type { AuditRunResult } from "@/types/audit";

type BannerItem = { text: string; kind: "header" | "spacer" | "summary"; h: number };

function resolveBadgePalette(tone: AuditRunResult["tone"]) {
  if (tone === "sage") return { bg: [46, 111, 94] as const, fg: [250, 246, 240] as const };
  if (tone === "ochre") return { bg: [200, 132, 32] as const, fg: [250, 246, 240] as const };
  return { bg: [182, 58, 46] as const, fg: [250, 246, 240] as const };
}

function resolveBannerTone(tone: AuditRunResult["tone"]) {
  if (tone === "sage") {
    return { bg: [231, 242, 238] as const, border: [46, 111, 94] as const, text: [26, 71, 59] as const };
  }
  if (tone === "ochre") {
    return { bg: [251, 241, 225] as const, border: [200, 132, 32] as const, text: [110, 70, 10] as const };
  }
  return { bg: [251, 234, 232] as const, border: [182, 58, 46] as const, text: [122, 32, 23] as const };
}

function renderTopBarHeader(ctx: PdfRenderContext, audit: AuditRunResult, verdictLabel: string): void {
  const { doc, pageWidth, margin, paintWarmCanvas } = ctx;
  paintWarmCanvas();
  doc.setFillColor(38, 26, 20);
  doc.rect(0, 0, pageWidth, 30, "F");

  const badgeColors = resolveBadgePalette(audit.tone);
  const badgeW = 54;
  const badgeX = pageWidth - margin - badgeW;
  doc.setFillColor(badgeColors.bg[0], badgeColors.bg[1], badgeColors.bg[2]);
  doc.roundedRect(badgeX, 6, badgeW, 8.5, 2, 2, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.4);
  doc.setTextColor(badgeColors.fg[0], badgeColors.fg[1], badgeColors.fg[2]);
  doc.text(sanitizePdfText(verdictLabel), badgeX + badgeW / 2, 11.4, { align: "center" });

  doc.setTextColor(250, 246, 240);
  doc.setFont("times", "normal");
  doc.setFontSize(15.5);
  const titleLines = doc.splitTextToSize(
    "AquaGate · Pre-Harvest Compliance Certificate",
    Math.min(122, badgeX - margin - 6)
  ) as string[];
  doc.text(titleLines, margin, 12);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.8);
  doc.setTextColor(217, 203, 184);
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
    doc.setFillColor(250, 246, 240);
    doc.setDrawColor(217, 203, 184);
    doc.roundedRect(margin, ctx.getY(), contentWidth, sliceH, 2, 2, "FD");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(107, 87, 75);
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
  const filesLines = doc.splitTextToSize(filesLabel, boxInnerWidth) as string[];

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
    valLines: doc.splitTextToSize(sanitizePdfText(String(col.val)), col.maxW) as string[],
  }));
  const metaRowBottom = 10.2 + Math.max(1, ...wrappedMetaCols.map((c) => c.valLines.length)) * 3.8 + 1.8;
  const metaH = metaRowBottom + filesLines.length * 3.8 + 3;

  const drawMetaCols = (cardH: number) => {
    doc.setFillColor(250, 246, 240);
    doc.setDrawColor(217, 203, 184);
    doc.roundedRect(margin, ctx.getY(), contentWidth, cardH, 2, 2, "FD");
    for (const col of wrappedMetaCols) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.6);
      doc.setTextColor(107, 87, 75);
      doc.text(col.label, col.x, ctx.getY() + 6);
      doc.setFont("courier", "bold");
      doc.setFontSize(8.2);
      doc.setTextColor(38, 26, 20);
      doc.text(col.valLines, col.x, ctx.getY() + 11.4);
    }
  };

  if (ctx.getY() + metaH <= maxBodyBottomY) {
    drawMetaCols(metaH);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(107, 87, 75);
    doc.text(filesLines, margin + boxLeftPad, ctx.getY() + metaRowBottom + 2);
    ctx.addY(metaH + 5);
  } else {
    drawMetaCols(metaRowBottom + 2);
    ctx.addY(metaRowBottom + 6);
    renderWrappedFilesList(ctx, filesLines);
  }
}

function drawSlicedBannerPage(
  ctx: PdfRenderContext,
  slice: BannerItem[],
  sliceH: number,
  topPad: number,
  bannerTone: ReturnType<typeof resolveBannerTone>
): void {
  const { doc, margin, contentWidth, boxLeftPad } = ctx;
  doc.setFillColor(bannerTone.bg[0], bannerTone.bg[1], bannerTone.bg[2]);
  doc.setDrawColor(bannerTone.border[0], bannerTone.border[1], bannerTone.border[2]);
  doc.roundedRect(margin, ctx.getY(), contentWidth, sliceH, 2, 2, "FD");
  let lineY = ctx.getY() + topPad;
  for (const item of slice) {
    if (item.kind !== "spacer") {
      doc.setFont("helvetica", item.kind === "header" ? "bold" : "normal");
      doc.setFontSize(item.kind === "header" ? 9.2 : 8.2);
      doc.setTextColor(bannerTone.text[0], bannerTone.text[1], bannerTone.text[2]);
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
  bannerTone: ReturnType<typeof resolveBannerTone>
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
    drawSlicedBannerPage(ctx, slice, sliceH, topPad, bannerTone);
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

  const bannerTone = resolveBannerTone(audit.tone);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.2);
  const headerLines = doc.splitTextToSize(sanitizePdfText(audit.header), boxInnerWidth) as string[];
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.2);
  const summaryLines = doc.splitTextToSize(sanitizePdfText(audit.summary), boxInnerWidth) as string[];

  const bannerItems: BannerItem[] = [
    ...headerLines.map((text) => ({ text, kind: "header" as const, h: 4.4 })),
    ...(headerLines.length > 0 && summaryLines.length > 0
      ? [{ text: "", kind: "spacer" as const, h: 1.0 }]
      : []),
    ...summaryLines.map((text) => ({ text, kind: "summary" as const, h: 4.0 })),
  ];
  const bannerH = 6.5 + bannerItems.reduce((sum, it) => sum + it.h, 0) + 3.5;

  if (ctx.getY() + bannerH <= maxBodyBottomY) {
    doc.setFillColor(bannerTone.bg[0], bannerTone.bg[1], bannerTone.bg[2]);
    doc.setDrawColor(bannerTone.border[0], bannerTone.border[1], bannerTone.border[2]);
    doc.roundedRect(margin, ctx.getY(), contentWidth, bannerH, 2, 2, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.2);
    doc.setTextColor(bannerTone.text[0], bannerTone.text[1], bannerTone.text[2]);
    doc.text(headerLines, margin + boxLeftPad, ctx.getY() + 6.5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.2);
    doc.text(summaryLines, margin + boxLeftPad, ctx.getY() + 6.5 + headerLines.length * 4.4 + 1);
    ctx.addY(bannerH + 6.5);
    return;
  }
  renderMultiPageBanner(ctx, bannerItems, headerLines.length, bannerTone);
}
