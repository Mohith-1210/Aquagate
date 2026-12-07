import { jsPDF } from "jspdf";
import {
  buildQualityManagerBrief,
  formatDateHuman,
  formatTonnageMt,
  hasVerifiedEphtIssueDate,
  isLegacyEphtProvenanceUnknown,
} from "@/lib/qm-guidance";
import type { AuditRunResult } from "@/types/audit";

/** Normalizes text for PDF Type1 WinAnsi fonts with fixed-width UTF-16 `\uXXXX` escaping matching filename sanitization. */
function sanitizePdfText(raw: string): string {
  const normalized = raw
    .replace(/\\/g, "\\\\")
    .replace(/₹\s*/g, "INR ")
    .replace(/≤/g, "<=")
    .replace(/≥/g, ">=")
    .replace(/→/g, "->")
    .replace(/—/g, "-")
    .replace(/–/g, "-")
    .replace(/•/g, "-");
  let out = "";
  for (let i = 0; i < normalized.length; i++) {
    const cu = normalized.charCodeAt(i);
    const ch = normalized.charAt(i);
    if ((cu <= 0x7e && cu >= 0x20) || (cu >= 0xa0 && cu <= 0xff)) {
      out += ch;
    } else if (ch === "\n" || ch === "\r" || ch === "\t") {
      out += ch;
    } else {
      out += `\\u${cu.toString(16).toUpperCase().padStart(4, "0")}`;
    }
  }
  return out;
}

/** Lossless fixed-width UTF-16 filename encoding preventing BMP/astral collisions, collapsed spaces, and wrapping separator loss. */
function sanitizePdfFilename(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const cu = raw.charCodeAt(i);
    if (cu === 0x5c) {
      out += "\\\\";
    } else if (cu === 0x22) {
      out += '\\"';
    } else if (cu >= 0x21 && cu <= 0x7e) {
      out += raw.charAt(i);
    } else {
      out += `\\u${cu.toString(16).toUpperCase().padStart(4, "0")}`;
    }
  }
  return out;
}

async function computeClientSha256Hex(payload: string): Promise<string> {
  if (typeof window !== "undefined" && window.crypto?.subtle) {
    const data = new TextEncoder().encode(payload);
    const digest = await window.crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  return "unavailable";
}

function getNitrofuranGroupHits(audit: AuditRunResult) {
  const keys = new Set(["nitrofurans", "aoz", "amoz", "ahd", "sem"]);
  return audit.extracted.labAnalytesUgKg.filter((a) => keys.has(a.key));
}

function isAnalytePrinted(audit: AuditRunResult, key: string): boolean {
  const isLegacyUnprovenanced = audit.extracted.ephtIssueDateVerified === undefined;
  if (key === "nitrofurans") {
    const hits = getNitrofuranGroupHits(audit);
    if (hits.some((h) => h.measuredUgKg > 0)) return true;
    return !isLegacyUnprovenanced && hits.some((h) => h.explicitlyPrinted === true);
  }
  const hit = audit.extracted.labAnalytesUgKg.find((a) => a.key === key);
  if (hit) {
    if (hit.measuredUgKg > 0) return true;
    return !isLegacyUnprovenanced && hit.explicitlyPrinted === true;
  }
  return false;
}

function getAnalyteValue(audit: AuditRunResult, key: string): number {
  if (key === "nitrofurans") {
    const hits = getNitrofuranGroupHits(audit);
    if (hits.length === 0) return 0;
    return Math.max(...hits.map((h) => h.measuredUgKg));
  }
  const hit = audit.extracted.labAnalytesUgKg.find((a) => a.key === key);
  return hit ? hit.measuredUgKg : 0;
}

function formatAnalyteCell(val: number): string {
  if (val <= 0) return "0.00 (ND)";
  return `${val.toFixed(val >= 10 ? 1 : 2)} µg/kg`;
}

function formatMarketThresholdCell(val: number, limit: number): string {
  const pass = val <= limit;
  const limText = limit === 0 ? "0.00 ND" : limit < 1 ? limit.toFixed(2) : limit.toFixed(0);
  return `${limText} · ${pass ? "PASS" : "FAIL"}`;
}

/**
 * Generates an executive, zero-overflow Pre-Harvest Compliance Certificate PDF with
 * aligned 4-market MRL tables, complete unclipped metadata, Quality Manager findings,
 * destination routing guidance, operational checklist, and SHA-256 Integrity Seal.
 */
export async function buildAuditPdfDocument(audit: AuditRunResult): Promise<jsPDF> {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const boxLeftPad = 5;
  const boxRightPad = 9; // >= 8mm right breathing room inside every card
  const boxInnerWidth = contentWidth - boxLeftPad - boxRightPad;

  const paintWarmCanvas = () => {
    doc.setFillColor(244, 237, 226);
    doc.rect(0, 0, pageWidth, pageHeight, "F");
  };

  let y = 0;
  const maxBodyBottomY = 272;

  const measureContinuationHeader = () => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    const contLeftLines = doc.splitTextToSize(
      sanitizePdfText(`AquaGate · Lot ${audit.lotId} (Continued)`),
      108
    ) as string[];
    doc.setFont("courier", "normal");
    doc.setFontSize(8);
    const contRightLines = doc.splitTextToSize(sanitizePdfText(audit.farmId), 64) as string[];
    const barH = Math.max(12, 6 + Math.max(contLeftLines.length, contRightLines.length) * 3.8);
    return { contLeftLines, contRightLines, barH };
  };
  const { contLeftLines, contRightLines, barH: contHeaderBarH } = measureContinuationHeader();

  const ensureSpace = (neededHeight: number) => {
    if (y + neededHeight <= maxBodyBottomY) return;
    doc.addPage();
    paintWarmCanvas();
    // Two-row-safe continuation header reusing pre-measured font-accurate barH
    doc.setFillColor(38, 26, 20);
    doc.rect(0, 0, pageWidth, contHeaderBarH, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(250, 246, 240);
    doc.text(contLeftLines, margin, 7.2);
    doc.setFont("courier", "normal");
    doc.setFontSize(8);
    doc.setTextColor(217, 203, 184);
    doc.text(contRightLines, pageWidth - margin, 7.2, { align: "right" });
    y = contHeaderBarH + 6;
  };

  const verdictLabel =
    audit.verdictLabel ??
    (audit.verdictStatus === "Export Ready"
      ? "CLEARED FOR EXPORT"
      : audit.verdictStatus === "Partially Eligible"
        ? "DELAY HARVEST"
        : "EXPORT BLOCKED");

  // Page 1 Canvas & Header Banner
  paintWarmCanvas();
  doc.setFillColor(38, 26, 20);
  doc.rect(0, 0, pageWidth, 30, "F");

  // Right-aligned verdict badge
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

  // Constrained header title (maxWidth <= 122mm so zero collision with right badge)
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

  // Lot Identification & Metadata Card (Full unclipped 5-file list & exact tonnage)
  y = 35;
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
  if (y + metaH <= maxBodyBottomY) {
    doc.setFillColor(250, 246, 240);
    doc.setDrawColor(217, 203, 184);
    doc.roundedRect(margin, y, contentWidth, metaH, 2, 2, "FD");

    for (const col of wrappedMetaCols) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.6);
      doc.setTextColor(107, 87, 75);
      doc.text(col.label, col.x, y + 6);

      doc.setFont("courier", "bold");
      doc.setFontSize(8.2);
      doc.setTextColor(38, 26, 20);
      doc.text(col.valLines, col.x, y + 11.4);
    }

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(107, 87, 75);
    doc.text(filesLines, margin + boxLeftPad, y + metaRowBottom + 2);
    y += metaH + 5;
  } else {
    // Draw metadata columns card cleanly, then paginate long audited-files list across pages
    const colsOnlyH = metaRowBottom + 2;
    doc.setFillColor(250, 246, 240);
    doc.setDrawColor(217, 203, 184);
    doc.roundedRect(margin, y, contentWidth, colsOnlyH, 2, 2, "FD");

    for (const col of wrappedMetaCols) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.6);
      doc.setTextColor(107, 87, 75);
      doc.text(col.label, col.x, y + 6);

      doc.setFont("courier", "bold");
      doc.setFontSize(8.2);
      doc.setTextColor(38, 26, 20);
      doc.text(col.valLines, col.x, y + 11.4);
    }
    y += colsOnlyH + 4;

    let fileLineIdx = 0;
    while (fileLineIdx < filesLines.length) {
      ensureSpace(12);
      const maxLinesHere = Math.max(1, Math.floor((maxBodyBottomY - y - 6) / 3.8));
      const slice = filesLines.slice(fileLineIdx, fileLineIdx + maxLinesHere);
      const sliceH = slice.length * 3.8 + 6;
      doc.setFillColor(250, 246, 240);
      doc.setDrawColor(217, 203, 184);
      doc.roundedRect(margin, y, contentWidth, sliceH, 2, 2, "FD");
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(107, 87, 75);
      doc.text(slice, margin + boxLeftPad, y + 5);
      y += sliceH + 4;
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

  if (y + bannerH <= maxBodyBottomY) {
    doc.setFillColor(bannerTone.bg[0], bannerTone.bg[1], bannerTone.bg[2]);
    doc.setDrawColor(bannerTone.border[0], bannerTone.border[1], bannerTone.border[2]);
    doc.roundedRect(margin, y, contentWidth, bannerH, 2, 2, "FD");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.2);
    doc.setTextColor(bannerTone.text[0], bannerTone.text[1], bannerTone.text[2]);
    doc.text(headerLines, margin + boxLeftPad, y + 6.5);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.2);
    doc.text(summaryLines, margin + boxLeftPad, y + 6.5 + headerLines.length * 4.4 + 1);
    y += bannerH + 6.5;
  } else {
    const minBannerChunkH =
      6.5 + (headerLines.length <= 4 ? headerLines.length * 4.4 + 9.0 : 14.0) + 4.0;
    ensureSpace(minBannerChunkH);
    let itemIdx = 0;
    let isFirstSlice = true;
    while (itemIdx < bannerItems.length) {
      const topPad = isFirstSlice && bannerItems.at(itemIdx)?.kind === "header" ? 6.5 : 5.5;
      const bottomPad = 4.0;
      const availHeight = maxBodyBottomY - y - topPad - bottomPad;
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
      while (slice.length > 0 && slice[slice.length - 1].kind === "spacer") {
        const popped = slice.pop()!;
        usedH -= popped.h;
      }
      const sliceH = topPad + usedH + bottomPad;

      doc.setFillColor(bannerTone.bg[0], bannerTone.bg[1], bannerTone.bg[2]);
      doc.setDrawColor(bannerTone.border[0], bannerTone.border[1], bannerTone.border[2]);
      doc.roundedRect(margin, y, contentWidth, sliceH, 2, 2, "FD");

      let lineY = y + topPad;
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
      y += sliceH;
      if (itemIdx < bannerItems.length) {
        ensureSpace(maxBodyBottomY + 1);
      }
    }
    y += 6.5;
  }

  // TABLE 1: Extracted Residue Analysis vs 4-Market Statutory Limits
  ensureSpace(48);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.2);
  doc.setTextColor(38, 26, 20);
  doc.text("Table 1 - Extracted Residue Analysis vs 4-Market Statutory Limits (µg/kg)", margin, y);

  y += 3.2;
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
  doc.rect(margin, y, contentWidth, 7.5, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(107, 87, 75);
  doc.text("SUBSTANCE", t1Cols.substance, y + 5);
  doc.text("EXTRACTED", t1Cols.extracted, y + 5);
  doc.text("USA (FDA)", t1Cols.usa, y + 5);
  doc.text("EU (EFSA)", t1Cols.eu, y + 5);
  doc.text("JAPAN (MHLW)", t1Cols.jp, y + 5);
  doc.text("CHINA (GACC)", t1Cols.cn, y + 5);

  const capVal = getAnalyteValue(audit, "chloramphenicol");
  const nitroVal = getAnalyteValue(audit, "nitrofurans");
  const mgVal = getAnalyteValue(audit, "malachite_green");
  const otcVal = getAnalyteValue(audit, "oxytetracycline");

  const capPrinted = isAnalytePrinted(audit, "chloramphenicol") || capVal > 0;
  const nitroPrinted = isAnalytePrinted(audit, "nitrofurans") || nitroVal > 0;
  const mgPrinted = isAnalytePrinted(audit, "malachite_green") || mgVal > 0;
  const otcPrinted = isAnalytePrinted(audit, "oxytetracycline") || otcVal > 0;

  const isLegacyZeroProvenance = audit.extracted.ephtIssueDateVerified === undefined;

  const table1Rows = [
    {
      name: "Chloramphenicol (CAP)",
      val: capVal,
      printed: capPrinted,
      legacyUnverified: isLegacyZeroProvenance && !capPrinted && capVal === 0,
      isBanned: capVal > 0,
      usa: capPrinted ? formatMarketThresholdCell(capVal, 0) : "Unverified",
      eu: capPrinted ? formatMarketThresholdCell(capVal, 0.15) : "Unverified",
      jp: capPrinted ? formatMarketThresholdCell(capVal, 0) : "Unverified",
      cn: capPrinted ? formatMarketThresholdCell(capVal, 0) : "Unverified",
    },
    {
      name: "Nitrofurans (AOZ/AMOZ)",
      val: nitroVal,
      printed: nitroPrinted,
      legacyUnverified: isLegacyZeroProvenance && !nitroPrinted && nitroVal === 0,
      isBanned: nitroVal > 0,
      usa: nitroPrinted ? formatMarketThresholdCell(nitroVal, 0) : "Unverified",
      eu: nitroPrinted ? formatMarketThresholdCell(nitroVal, 0.5) : "Unverified",
      jp: nitroPrinted ? formatMarketThresholdCell(nitroVal, 0) : "Unverified",
      cn: nitroPrinted ? formatMarketThresholdCell(nitroVal, 0) : "Unverified",
    },
    {
      name: "Malachite Green / LMG",
      val: mgVal,
      printed: mgPrinted,
      legacyUnverified: isLegacyZeroProvenance && !mgPrinted && mgVal === 0,
      isBanned: mgVal > 0,
      usa: mgPrinted ? formatMarketThresholdCell(mgVal, 0) : "Unverified",
      eu: mgPrinted ? formatMarketThresholdCell(mgVal, 0.5) : "Unverified",
      jp: mgPrinted ? formatMarketThresholdCell(mgVal, 0) : "Unverified",
      cn: mgPrinted ? formatMarketThresholdCell(mgVal, 0) : "Unverified",
    },
    {
      name: "Oxytetracycline (OTC)",
      val: otcVal,
      printed: otcPrinted,
      legacyUnverified: isLegacyZeroProvenance && !otcPrinted && otcVal === 0,
      isBanned: false,
      usa: otcPrinted ? formatMarketThresholdCell(otcVal, 2000) : "Unverified",
      eu: otcPrinted ? formatMarketThresholdCell(otcVal, 100) : "Unverified",
      jp: otcPrinted ? formatMarketThresholdCell(otcVal, 200) : "Unverified",
      cn: otcPrinted ? formatMarketThresholdCell(otcVal, 100) : "Unverified",
    },
  ];

  y += 7.5;
  for (const row of table1Rows) {
    const isLegacyRow = !row.printed && row.legacyUnverified;
    const rowH = isLegacyRow ? 10.2 : 8.2;
    const midY = y + (isLegacyRow ? 5.9 : 5.4);
    doc.setFillColor(250, 246, 240);
    doc.setDrawColor(217, 203, 184);
    doc.rect(margin, y, contentWidth, rowH, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.6);
    doc.setTextColor(38, 26, 20);
    doc.text(row.name, t1Cols.substance, midY);

    // Paint extracted reading red ONLY when banned or failing any regulatory limit
    const rowCells = [
      { txt: row.usa, x: t1Cols.usa },
      { txt: row.eu, x: t1Cols.eu },
      { txt: row.jp, x: t1Cols.jp },
      { txt: row.cn, x: t1Cols.cn },
    ];
    const rowFailedAny = row.isBanned || rowCells.some((c) => c.txt.includes("FAIL"));

    doc.setFont("courier", "bold");
    doc.setFontSize(isLegacyRow ? 6.8 : 7.4);
    if (!row.printed) {
      doc.setTextColor(145, 92, 16); // Amber — not explicitly printed or legacy unprovenanced
    } else if (rowFailedAny) {
      doc.setTextColor(182, 58, 46); // Crimson — violation / banned
    } else if (row.val > 0) {
      doc.setTextColor(38, 26, 20); // Neutral espresso — compliant permitted detection
    } else {
      doc.setTextColor(26, 71, 59); // Coastal sage — Non-Detected
    }
    if (row.printed) {
      doc.text(formatAnalyteCell(row.val), t1Cols.extracted, midY);
    } else if (isLegacyRow) {
      doc.text(["Legacy result", "unverified"], t1Cols.extracted, y + 4.2);
    } else {
      doc.text("Not Printed", t1Cols.extracted, midY);
    }

    for (const c of rowCells) {
      const isFail = c.txt.includes("FAIL");
      const isUnverified = !row.printed || c.txt === "Unverified";
      doc.setFont("courier", isFail ? "bold" : "normal");
      doc.setFontSize(7.2);
      if (isUnverified) {
        doc.setTextColor(107, 87, 75);
      } else {
        doc.setTextColor(isFail ? 182 : 26, isFail ? 58 : 71, isFail ? 46 : 59);
      }
      doc.text(c.txt, c.x, midY);
    }
    y += rowH;
  }

  // TABLE 2: Cross-Document Integrity & MPEDA e-PHT Validity (full unclipped dates)
  y += 6;
  ensureSpace(40);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.2);
  doc.setTextColor(38, 26, 20);
  doc.text("Table 2 - Cross-Document Traceability & MPEDA e-PHT Validity Audit", margin, y);

  y += 3.2;
  const conflictFields = new Set(
    (audit.integrityAlert?.conflicts ?? []).map((c) => c.field.toLowerCase())
  );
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
      observed: farmConflict || farmCovered ? audit.farmId : `${audit.farmId} (${farmDocs}/${totalDocs} files)`,
      standard: farmCovered ? "100% Match" : `${farmDocs}/${totalDocs} Docs`,
      status: farmConflict ? "MISMATCH" : farmCovered ? "VERIFIED" : "PARTIAL",
    },
    {
      check: "Pond ID & Species Consistency",
      observed: `${audit.extracted.pondNumber} · ${audit.extracted.species}`,
      standard: pondCovered && speciesCovered ? "100% Match" : `P:${pondDocs}/${totalDocs} S:${speciesDocs}/${totalDocs}`,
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
    doc.rect(margin, y, contentWidth, rowH, "FD");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.6);
    doc.setTextColor(38, 26, 20);
    doc.text(checkLines, margin + 3, y + 5);

    doc.setFont("courier", "normal");
    doc.setFontSize(7.4);
    doc.text(obsLines, margin + 49, y + 5);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.4);
    doc.setTextColor(107, 87, 75);
    doc.text(sanitizePdfText(r.standard), margin + 125, y + 5);

    const bad =
      r.status.includes("MISMATCH") ||
      r.status.includes("EXPIRED") ||
      r.status.includes("UNVERIFIED") ||
      r.status.includes("CONFLICT");
    const warn = r.status.includes("LEGACY") || r.status === "PARTIAL";
    doc.setFont("courier", "bold");
    doc.setFontSize(7.6);
    if (warn) {
      doc.setTextColor(163, 106, 22);
    } else {
      doc.setTextColor(bad ? 182 : 26, bad ? 58 : 71, bad ? 46 : 59);
    }
    doc.text(sanitizePdfText(r.status), pageWidth - margin - 3, y + 5, { align: "right" });
    y += rowH;
  }

  // Quality Manager Decision & Export Routing Sections (Zero developer jargon)
  const qmBrief = buildQualityManagerBrief(audit);

  // 1) WHAT WAS FOUND (Paginated per-finding sized cleanly under the exact measured continuation header)
  y += 6.5;
  const availCardInnerH = Math.max(24, maxBodyBottomY - (contHeaderBarH + 6) - 12);
  interface RenderedFinding {
    severity: "critical" | "warning" | "ok";
    tLines: string[];
    dLines: string[];
    h: number;
  }

  const rawFindings: RenderedFinding[] = qmBrief.findings.map((f) => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    const titleStr = sanitizePdfText(`• ${f.title}`);
    const tLines = doc.splitTextToSize(titleStr, boxInnerWidth) as string[];

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.8);
    const dLines = doc.splitTextToSize(sanitizePdfText(f.detail), boxInnerWidth - 3) as string[];
    return { severity: f.severity, tLines, dLines, h: tLines.length * 3.8 + dLines.length * 3.7 + 2.5 };
  });

  // Split any extraordinary single finding exceeding measured available card height across slices
  const findingPieces: RenderedFinding[] = [];
  for (const item of rawFindings) {
    if (item.h <= availCardInnerH) {
      findingPieces.push(item);
      continue;
    }
    const maxDetailFirst = Math.max(
      2,
      Math.floor((availCardInnerH - item.tLines.length * 3.8 - 2.5) / 3.7)
    );
    const maxDetailCont = Math.max(2, Math.floor((availCardInnerH - 3.8 - 2.5) / 3.7));
    let idx = 0;
    while (idx < item.dLines.length) {
      const cap = idx === 0 ? maxDetailFirst : maxDetailCont;
      const sliceLines = item.dLines.slice(idx, idx + cap);
      const tLines = idx === 0 ? item.tLines : [`${item.tLines[0] ?? "• Finding"} (cont.)`];
      findingPieces.push({
        severity: item.severity,
        tLines,
        dLines: sliceLines,
        h: tLines.length * 3.8 + sliceLines.length * 3.7 + 2.5,
      });
      idx += sliceLines.length;
    }
  }

  let fIdx = 0;
  let isFirstFindingCard = true;
  while (fIdx < findingPieces.length) {
    const firstPiece = findingPieces.at(fIdx);
    if (!firstPiece) break;
    const minNeededForCard = 11 + firstPiece.h;
    ensureSpace(minNeededForCard);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.2);
    doc.setTextColor(38, 26, 20);
    doc.text(
      isFirstFindingCard
        ? "1. What Was Found (Quality Manager Audit Findings)"
        : "1. What Was Found (Continued)",
      margin,
      y
    );
    y += 3.2;

    const availInner = maxBodyBottomY - y - 8;
    const cardItems: RenderedFinding[] = [];
    let usedInner = 0;
    while (fIdx < findingPieces.length) {
      const next = findingPieces.at(fIdx);
      if (!next) break;
      if (cardItems.length > 0 && usedInner + next.h > availInner) {
        break;
      }
      cardItems.push(next);
      usedInner += next.h;
      fIdx++;
    }

    const cardH = 6 + usedInner + 2;
    doc.setFillColor(250, 246, 240);
    doc.setDrawColor(217, 203, 184);
    doc.roundedRect(margin, y, contentWidth, cardH, 2, 2, "FD");

    let fy = y + 5.5;
    for (const item of cardItems) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8);
      if (item.severity === "critical") doc.setTextColor(182, 58, 46);
      else if (item.severity === "warning") doc.setTextColor(145, 92, 16);
      else doc.setTextColor(26, 71, 59);
      doc.text(item.tLines, margin + boxLeftPad, fy);
      fy += item.tLines.length * 3.8;

      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.8);
      doc.setTextColor(38, 26, 20);
      doc.text(item.dLines, margin + boxLeftPad + 3, fy);
      fy += item.dLines.length * 3.7 + 2.5;
    }

    y += cardH + (fIdx < findingPieces.length ? 4 : 0);
    isFirstFindingCard = false;
  }

  // 2) WHERE CAN THIS LOT BE EXPORTED?
  y += 5.5;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.6);
  const destHeadlineLines = doc.splitTextToSize(
    sanitizePdfText(qmBrief.destination.headline),
    boxInnerWidth
  ) as string[];
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.9);
  const eligLines = doc.splitTextToSize(
    sanitizePdfText(`Eligible Now: ${qmBrief.destination.eligibleMarketsLabel}`),
    boxInnerWidth
  ) as string[];
  const blockLines = doc.splitTextToSize(
    sanitizePdfText(`Blocked / Held: ${qmBrief.destination.blockedMarketsLabel}`),
    boxInnerWidth
  ) as string[];
  const expLines = doc.splitTextToSize(
    sanitizePdfText(qmBrief.destination.explanation),
    boxInnerWidth
  ) as string[];

  const destCardH =
    6 +
    destHeadlineLines.length * 4.2 +
    eligLines.length * 3.8 +
    blockLines.length * 3.8 +
    expLines.length * 3.8 +
    5;
  ensureSpace(destCardH + 7);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.2);
  doc.setTextColor(38, 26, 20);
  doc.text("2. Where Can This Lot Be Exported? (Destination Guidance)", margin, y);
  y += 3.2;

  const destTone =
    qmBrief.destination.caseType === "cleared_all"
      ? { bg: [231, 242, 238] as const, border: [46, 111, 94] as const, head: [26, 71, 59] as const }
      : qmBrief.destination.caseType === "partial_split"
        ? { bg: [251, 241, 225] as const, border: [200, 132, 32] as const, head: [110, 70, 10] as const }
        : { bg: [251, 234, 232] as const, border: [182, 58, 46] as const, head: [122, 32, 23] as const };

  doc.setFillColor(destTone.bg[0], destTone.bg[1], destTone.bg[2]);
  doc.setDrawColor(destTone.border[0], destTone.border[1], destTone.border[2]);
  doc.roundedRect(margin, y, contentWidth, destCardH, 2, 2, "FD");

  let dy = y + 6;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.6);
  doc.setTextColor(destTone.head[0], destTone.head[1], destTone.head[2]);
  doc.text(destHeadlineLines, margin + boxLeftPad, dy);
  dy += destHeadlineLines.length * 4.2 + 1;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.9);
  doc.setTextColor(38, 26, 20);
  doc.text(eligLines, margin + boxLeftPad, dy);
  dy += eligLines.length * 3.8 + 0.5;

  doc.text(blockLines, margin + boxLeftPad, dy);
  dy += blockLines.length * 3.8 + 1.5;

  doc.setFont("helvetica", "normal");
  doc.text(expLines, margin + boxLeftPad, dy);

  // 3) REQUIRED NEXT STEPS FOR QUALITY MANAGER
  y += destCardH + 5.5;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  const stepWrapped = qmBrief.nextSteps.map((step, idx) =>
    doc.splitTextToSize(sanitizePdfText(`${idx + 1}. ${step}`), boxInnerWidth) as string[]
  );
  const stepsH = 6 + stepWrapped.reduce((acc, lines) => acc + lines.length * 3.9 + 1.5, 0) + 3;
  ensureSpace(stepsH + 7);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.2);
  doc.setTextColor(38, 26, 20);
  doc.text("3. Required Next Steps for Quality Manager", margin, y);
  y += 3.2;

  doc.setFillColor(250, 246, 240);
  doc.setDrawColor(217, 203, 184);
  doc.roundedRect(margin, y, contentWidth, stepsH, 2, 2, "FD");

  let sy = y + 5.8;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(38, 26, 20);
  for (const lines of stepWrapped) {
    doc.text(lines, margin + boxLeftPad, sy);
    sy += lines.length * 3.9 + 1.5;
  }

  // SHA-256 Audit Integrity Seal Footer Box (place in reserved 263-277mm zone when cursor <= 268mm; paginate only if below)
  y += stepsH + 6;
  const sealBoxH = 14;
  const maxSealTopY = 282 - sealBoxH;
  if (y > maxSealTopY) {
    ensureSpace(maxBodyBottomY + 1);
  }
  const sealY = Math.max(y, 263);

  const sealPayload = JSON.stringify({
    id: audit.id,
    lotId: audit.lotId,
    farmId: audit.farmId,
    verdictLabel,
    cap: capVal,
    nitro: nitroVal,
    mg: mgVal,
    otc: otcVal,
    ephtAgeDays: audit.extracted.ePhtAgeDays,
  });
  const sealHash = audit.sha256Seal ?? (await computeClientSha256Hex(sealPayload));

  doc.setFillColor(237, 227, 212);
  doc.setDrawColor(217, 203, 184);
  doc.roundedRect(margin, sealY, contentWidth, sealBoxH, 2, 2, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.4);
  doc.setTextColor(38, 26, 20);
  doc.text("SHA-256 AUDIT INTEGRITY SEAL", margin + boxLeftPad, sealY + 5.2);
  doc.setFont("courier", "normal");
  doc.setFontSize(7.1);
  doc.setTextColor(107, 87, 75);
  doc.text(sanitizePdfText(sealHash), margin + boxLeftPad, sealY + 10.2);

  // Consistent bottom footer across every page
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(107, 87, 75);
    doc.text("AquaGate · Verified before the net hits the water.", margin, 287);
    doc.text(
      sanitizePdfText(`Audit Record ID: ${audit.id}   ·   Page ${p} of ${totalPages}`),
      pageWidth - margin,
      287,
      { align: "right" }
    );
  }

  return doc;
}

/** Downloads the Pre-Harvest Compliance Certificate PDF for a completed audit run. */
export async function downloadAuditPdfReport(audit: AuditRunResult): Promise<void> {
  const doc = await buildAuditPdfDocument(audit);
  doc.save(`AquaGate_${audit.lotId}_Compliance_Certificate.pdf`);
}
