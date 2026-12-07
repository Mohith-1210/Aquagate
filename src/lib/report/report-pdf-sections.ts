import {
  formatDateHuman,
  formatTonnageMt,
  hasVerifiedEphtIssueDate,
  isLegacyEphtProvenanceUnknown,
} from "@/lib/guidance/qm-guidance";
import {
  formatAnalyteCell,
  formatMarketThresholdCell,
  getAnalyteValue,
  isAnalytePrinted,
  sanitizePdfFilename,
  sanitizePdfText,
  type PdfRenderContext,
} from "@/lib/report/report-pdf-helpers";
import type { AuditRunResult } from "@/types/audit";

/** Renders top header banner + metadata card + color-toned verdict summary box cleanly across page boundaries. */
export function renderPdfHeaderMetadataAndBanner(
  ctx: PdfRenderContext,
  audit: AuditRunResult,
  verdictLabel: string
): void {
  const {
    doc,
    pageWidth,
    margin,
    contentWidth,
    boxLeftPad,
    boxInnerWidth,
    maxBodyBottomY,
    paintWarmCanvas,
    ensureSpace,
  } = ctx;

  paintWarmCanvas();
  doc.setFillColor(38, 26, 20);
  doc.rect(0, 0, pageWidth, 30, "F");

  const badgeColors =
    audit.tone === "sage"
      ? { bg: [46, 111, 94] as const, fg: [250, 246, 240] as const }
      : audit.tone === "ochre"
        ? { bg: [200, 132, 32] as const, fg: [250, 246, 240] as const }
        : { bg: [182, 58, 46] as const, fg: [250, 246, 240] as const };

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
    {
      label: "HARVEST DATE",
      val:
        audit.extracted.harvestDateVerified === false
          ? "Unverified"
          : audit.extracted.harvestDateVerified === undefined && audit.extracted.harvestDate
            ? `${formatDateHuman(audit.extracted.harvestDate)} (Legacy)`
            : formatDateHuman(audit.extracted.harvestDate),
      x: margin + boxLeftPad + 151,
      maxW: 23,
    },
  ];

  doc.setFont("courier", "bold");
  doc.setFontSize(8.2);
  const wrappedMetaCols = metaCols.map((col) => ({
    ...col,
    valLines: doc.splitTextToSize(sanitizePdfText(String(col.val)), col.maxW) as string[],
  }));
  const maxMetaLines = Math.max(1, ...wrappedMetaCols.map((c) => c.valLines.length));
  const metaRowBottom = 10.2 + maxMetaLines * 3.8 + 1.8;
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
    const colsOnlyH = metaRowBottom + 2;
    drawMetaCols(colsOnlyH);
    ctx.addY(colsOnlyH + 4);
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

  const bannerTone =
    audit.tone === "sage"
      ? { bg: [231, 242, 238] as const, border: [46, 111, 94] as const, text: [26, 71, 59] as const }
      : audit.tone === "ochre"
        ? { bg: [251, 241, 225] as const, border: [200, 132, 32] as const, text: [110, 70, 10] as const }
        : { bg: [251, 234, 232] as const, border: [182, 58, 46] as const, text: [122, 32, 23] as const };

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.2);
  const headerLines = doc.splitTextToSize(sanitizePdfText(audit.header), boxInnerWidth) as string[];
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.2);
  const summaryLines = doc.splitTextToSize(sanitizePdfText(audit.summary), boxInnerWidth) as string[];

  type BannerItem = { text: string; kind: "header" | "spacer" | "summary"; h: number };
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

  ensureSpace(6.5 + (headerLines.length <= 4 ? headerLines.length * 4.4 + 9.0 : 14.0) + 4.0);
  let itemIdx = 0;
  let isFirstSlice = true;
  while (itemIdx < bannerItems.length) {
    const topPad = isFirstSlice && bannerItems.at(itemIdx)?.kind === "header" ? 6.5 : 5.5;
    const bottomPad = 4.0;
    const availHeight = maxBodyBottomY - ctx.getY() - topPad - bottomPad;
    const slice: BannerItem[] = [];
    let usedH = 0;
    while (itemIdx < bannerItems.length) {
      const nextItem = bannerItems.at(itemIdx);
      if (!nextItem) break;
      if (nextItem.kind === "spacer" && slice.length === 0) {
        itemIdx++;
        continue;
      }
      if (slice.length > 0 && usedH + nextItem.h > availHeight) break;
      slice.push(nextItem);
      usedH += nextItem.h;
      itemIdx++;
    }
    while (slice.length > 0 && slice.at(-1)?.kind === "spacer") {
      const popped = slice.pop();
      if (popped) usedH -= popped.h;
    }
    const sliceH = topPad + usedH + bottomPad;
    doc.setFillColor(bannerTone.bg[0], bannerTone.bg[1], bannerTone.bg[2]);
    doc.setDrawColor(bannerTone.border[0], bannerTone.border[1], bannerTone.border[2]);
    doc.roundedRect(margin, ctx.getY(), contentWidth, sliceH, 2, 2, "FD");
    let lineY = ctx.getY() + topPad;
    for (const item of slice) {
      if (item.kind === "header") {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(9.2);
        doc.setTextColor(bannerTone.text[0], bannerTone.text[1], bannerTone.text[2]);
        doc.text(item.text, margin + boxLeftPad, lineY);
      } else if (item.kind === "summary") {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.2);
        doc.setTextColor(bannerTone.text[0], bannerTone.text[1], bannerTone.text[2]);
        doc.text(item.text, margin + boxLeftPad, lineY);
      }
      lineY += item.h;
    }
    isFirstSlice = false;
    ctx.addY(sliceH);
    if (itemIdx < bannerItems.length) ensureSpace(maxBodyBottomY + 1);
  }
  ctx.addY(6.5);
}

/** Renders Table 1 (4-Market Limits) and Table 2 (Cross-Document & e-PHT Validity). */
export function renderPdfResidueAndIntegrityTables(
  ctx: PdfRenderContext,
  audit: AuditRunResult
): { capVal: number; nitroVal: number; mgVal: number; otcVal: number } {
  const { doc, pageWidth, margin, contentWidth, ensureSpace } = ctx;

  ensureSpace(48);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.2);
  doc.setTextColor(38, 26, 20);
  doc.text("Table 1 - Extracted Residue Analysis vs 4-Market Statutory Limits (µg/kg)", margin, ctx.getY());
  ctx.addY(3.2);

  const t1Cols = {
    substance: margin + 3,
    extracted: margin + 48,
    usa: margin + 74,
    eu: margin + 101,
    jp: margin + 128,
    cn: margin + 156,
  };

  doc.setFillColor(237, 227, 212);
  doc.setDrawColor(217, 203, 184);
  doc.rect(margin, ctx.getY(), contentWidth, 7.5, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(107, 87, 75);
  doc.text("SUBSTANCE", t1Cols.substance, ctx.getY() + 5);
  doc.text("EXTRACTED", t1Cols.extracted, ctx.getY() + 5);
  doc.text("USA (FDA)", t1Cols.usa, ctx.getY() + 5);
  doc.text("EU (EFSA)", t1Cols.eu, ctx.getY() + 5);
  doc.text("JAPAN (MHLW)", t1Cols.jp, ctx.getY() + 5);
  doc.text("CHINA (GACC)", t1Cols.cn, ctx.getY() + 5);

  const capVal = getAnalyteValue(audit, "chloramphenicol");
  const nitroVal = getAnalyteValue(audit, "nitrofurans");
  const mgVal = getAnalyteValue(audit, "malachite_green");
  const otcVal = getAnalyteValue(audit, "oxytetracycline");
  const capPrinted = isAnalytePrinted(audit, "chloramphenicol") || capVal > 0;
  const nitroPrinted = isAnalytePrinted(audit, "nitrofurans") || nitroVal > 0;
  const mgPrinted = isAnalytePrinted(audit, "malachite_green") || mgVal > 0;
  const otcPrinted = isAnalytePrinted(audit, "oxytetracycline") || otcVal > 0;
  const isLegacyZeroProvenance = audit.extracted.ephtIssueDateVerified === undefined;

  const mkRow = (
    name: string,
    val: number,
    printed: boolean,
    isBanned: boolean,
    limits: [number, number, number, number]
  ) => ({
    name,
    val,
    printed,
    legacyUnverified: isLegacyZeroProvenance && !printed && val === 0,
    isBanned,
    usa: printed ? formatMarketThresholdCell(val, limits[0]) : "Unverified",
    eu: printed ? formatMarketThresholdCell(val, limits[1]) : "Unverified",
    jp: printed ? formatMarketThresholdCell(val, limits[2]) : "Unverified",
    cn: printed ? formatMarketThresholdCell(val, limits[3]) : "Unverified",
  });

  const table1Rows = [
    mkRow("Chloramphenicol (CAP)", capVal, capPrinted, capVal > 0, [0, 0.15, 0, 0]),
    mkRow("Nitrofurans (AOZ/AMOZ)", nitroVal, nitroPrinted, nitroVal > 0, [0, 0.5, 0, 0]),
    mkRow("Malachite Green / LMG", mgVal, mgPrinted, mgVal > 0, [0, 0.5, 0, 0]),
    mkRow("Oxytetracycline (OTC)", otcVal, otcPrinted, false, [2000, 100, 200, 100]),
  ];

  ctx.addY(7.5);
  for (const row of table1Rows) {
    const isLegacyRow = !row.printed && row.legacyUnverified;
    const rowH = isLegacyRow ? 10.2 : 8.2;
    const midY = ctx.getY() + (isLegacyRow ? 5.9 : 5.4);
    doc.setFillColor(250, 246, 240);
    doc.setDrawColor(217, 203, 184);
    doc.rect(margin, ctx.getY(), contentWidth, rowH, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.6);
    doc.setTextColor(38, 26, 20);
    doc.text(row.name, t1Cols.substance, midY);

    const rowCells = [
      { txt: row.usa, x: t1Cols.usa },
      { txt: row.eu, x: t1Cols.eu },
      { txt: row.jp, x: t1Cols.jp },
      { txt: row.cn, x: t1Cols.cn },
    ];
    const rowFailedAny = row.isBanned || rowCells.some((c) => c.txt.includes("FAIL"));

    doc.setFont("courier", "bold");
    doc.setFontSize(isLegacyRow ? 6.8 : 7.4);
    if (!row.printed) doc.setTextColor(145, 92, 16);
    else if (rowFailedAny) doc.setTextColor(182, 58, 46);
    else if (row.val > 0) doc.setTextColor(38, 26, 20);
    else doc.setTextColor(26, 71, 59);

    if (row.printed) doc.text(formatAnalyteCell(row.val), t1Cols.extracted, midY);
    else if (isLegacyRow) doc.text(["Legacy result", "unverified"], t1Cols.extracted, ctx.getY() + 4.2);
    else doc.text("Not Printed", t1Cols.extracted, midY);

    for (const c of rowCells) {
      const isFail = c.txt.includes("FAIL");
      const isUnverified = !row.printed || c.txt === "Unverified";
      doc.setFont("courier", isFail ? "bold" : "normal");
      doc.setFontSize(7.2);
      if (isUnverified) doc.setTextColor(107, 87, 75);
      else doc.setTextColor(isFail ? 182 : 26, isFail ? 58 : 71, isFail ? 46 : 59);
      doc.text(c.txt, c.x, midY);
    }
    ctx.addY(rowH);
  }

  ctx.addY(6);
  ensureSpace(40);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.2);
  doc.setTextColor(38, 26, 20);
  doc.text("Table 2 - Cross-Document Traceability & MPEDA e-PHT Validity Audit", margin, ctx.getY());
  ctx.addY(3.2);

  const conflictFields = new Set((audit.integrityAlert?.conflicts ?? []).map((c) => c.field.toLowerCase()));
  const claims = audit.extracted.documentClaims ?? [];
  const totalDocs = audit.files.length;
  const farmDocs = claims.filter((c) => Boolean(c.farmId?.trim()) && c.farmIdFromText === true).length;
  const pondDocs = claims.filter((c) => Boolean(c.pondNumber?.trim()) && c.pondFromText === true).length;
  const speciesDocs = claims.filter((c) => Boolean(c.species?.trim()) && c.speciesFromText === true).length;
  const farmCovered = totalDocs > 0 && farmDocs >= totalDocs;
  const pondCovered = totalDocs > 0 && pondDocs >= totalDocs;
  const speciesCovered = totalDocs > 0 && speciesDocs >= totalDocs;
  const farmConflict = Array.from(conflictFields).some((f) => f.includes("farm"));
  const pondSpeciesConflict = Array.from(conflictFields).some(
    (f) => f.includes("pond") || f.includes("species")
  );

  const ephtIssueVerified = hasVerifiedEphtIssueDate(audit);
  const legacyEphtUnknown = isLegacyEphtProvenanceUnknown(audit);
  const ephtReadable = ephtIssueVerified || legacyEphtUnknown;
  const negativeEphtAge = ephtReadable && audit.extracted.ePhtAgeDays < 0;
  const ephtLegacyValid =
    legacyEphtUnknown && audit.extracted.ePhtAgeDays <= 20 && audit.extracted.ePhtAgeDays >= 0;

  const table2Rows = [
    {
      check: "Farm ID Consistency (Docs 01-05)",
      observed:
        farmConflict || farmCovered ? audit.farmId : `${audit.farmId} (${farmDocs}/${totalDocs} files)`,
      standard: farmCovered ? "100% Match" : `${farmDocs}/${totalDocs} Docs`,
      status: farmConflict ? "MISMATCH" : farmCovered ? "VERIFIED" : "PARTIAL",
    },
    {
      check: "Pond ID & Species Consistency",
      observed: `${audit.extracted.pondNumber} · ${audit.extracted.species}`,
      standard:
        pondCovered && speciesCovered
          ? "100% Match"
          : `P:${pondDocs}/${totalDocs} S:${speciesDocs}/${totalDocs}`,
      status: pondSpeciesConflict ? "MISMATCH" : pondCovered && speciesCovered ? "VERIFIED" : "PARTIAL",
    },
    {
      check: "MPEDA e-PHT Validity Window",
      observed: ephtIssueVerified
        ? `Issued ${formatDateHuman(audit.extracted.ephtIssueDate)} vs Harvest ${formatDateHuman(audit.extracted.harvestDate)} (${audit.extracted.ePhtAgeDays} days)`
        : legacyEphtUnknown
          ? `Legacy stored date ${formatDateHuman(audit.extracted.ephtIssueDate)} (${audit.extracted.ePhtAgeDays} days — provenance unverified)`
          : audit.extracted.harvestDateVerified === false && Boolean(audit.extracted.ephtIssueDate?.trim())
            ? `Issued ${formatDateHuman(audit.extracted.ephtIssueDate)} · Planned harvest date missing (Doc 05)`
            : audit.extracted.harvestDateVerified === false
              ? "Planned harvest (Doc 05) & e-PHT issue date (Doc 04) missing"
              : "Issue date missing or unverified (Doc 04)",
      standard: "Max 20 days",
      status: !ephtReadable
        ? "UNVERIFIED"
        : negativeEphtAge
          ? "CHRONOLOGY CONFLICT"
          : audit.extracted.ePhtAgeDays > 20
            ? `EXPIRED (+${Math.max(0, audit.extracted.ePhtAgeDays - 20)}d)`
            : ephtLegacyValid
              ? "LEGACY UNCONFIRMED"
              : "PASS",
    },
  ];

  for (const r of table2Rows) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.6);
    const checkLines = doc.splitTextToSize(sanitizePdfText(r.check), 44) as string[];
    doc.setFont("courier", "normal");
    doc.setFontSize(7.4);
    const obsLines = doc.splitTextToSize(sanitizePdfText(r.observed), 73) as string[];
    const rowH = Math.max(checkLines.length, obsLines.length) * 3.8 + 4.4;
    ensureSpace(rowH);

    doc.setFillColor(250, 246, 240);
    doc.setDrawColor(217, 203, 184);
    doc.rect(margin, ctx.getY(), contentWidth, rowH, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.6);
    doc.setTextColor(38, 26, 20);
    doc.text(checkLines, margin + 3, ctx.getY() + 5);
    doc.setFont("courier", "normal");
    doc.setFontSize(7.4);
    doc.text(obsLines, margin + 49, ctx.getY() + 5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.4);
    doc.setTextColor(107, 87, 75);
    doc.text(sanitizePdfText(r.standard), margin + 125, ctx.getY() + 5);

    const bad =
      r.status.includes("MISMATCH") ||
      r.status.includes("EXPIRED") ||
      r.status.includes("UNVERIFIED") ||
      r.status.includes("CONFLICT");
    const warn = r.status.includes("LEGACY") || r.status === "PARTIAL";
    doc.setFont("courier", "bold");
    doc.setFontSize(7.6);
    if (warn) doc.setTextColor(163, 106, 22);
    else doc.setTextColor(bad ? 182 : 26, bad ? 58 : 71, bad ? 46 : 59);
    doc.text(sanitizePdfText(r.status), pageWidth - margin - 3, ctx.getY() + 5, { align: "right" });
    ctx.addY(rowH);
  }

  return { capVal, nitroVal, mgVal, otcVal };
}
