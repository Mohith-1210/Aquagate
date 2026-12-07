import {
  formatDateHuman,
  hasVerifiedEphtIssueDate,
  isLegacyEphtProvenanceUnknown,
} from "@/lib/guidance/qm-guidance";
import { renderPdfHeaderMetadataAndBanner } from "@/lib/report/report-pdf-banner";
import {
  formatAnalyteCell,
  formatMarketThresholdCell,
  getAnalyteValue,
  isAnalytePrinted,
  sanitizePdfText,
  type PdfRenderContext,
} from "@/lib/report/report-pdf-helpers";
import type { AuditRunResult } from "@/types/audit";

export { renderPdfHeaderMetadataAndBanner };

interface Table1Row {
  name: string;
  val: number;
  printed: boolean;
  legacyUnverified: boolean;
  isBanned: boolean;
  usa: string;
  eu: string;
  jp: string;
  cn: string;
}

function renderResidueTableHeader(ctx: PdfRenderContext, cols: Record<string, number>): void {
  const { doc, margin, contentWidth, ensureSpace } = ctx;
  ensureSpace(48);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.2);
  doc.setTextColor(38, 26, 20);
  doc.text("Table 1 - Extracted Residue Analysis vs 4-Market Statutory Limits (µg/kg)", margin, ctx.getY());
  ctx.addY(3.2);

  doc.setFillColor(237, 227, 212);
  doc.setDrawColor(217, 203, 184);
  doc.rect(margin, ctx.getY(), contentWidth, 7.5, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(107, 87, 75);
  doc.text("SUBSTANCE", cols.substance ?? margin + 3, ctx.getY() + 5);
  doc.text("EXTRACTED", cols.extracted ?? margin + 48, ctx.getY() + 5);
  doc.text("USA (FDA)", cols.usa ?? margin + 74, ctx.getY() + 5);
  doc.text("EU (EFSA)", cols.eu ?? margin + 101, ctx.getY() + 5);
  doc.text("JAPAN (MHLW)", cols.jp ?? margin + 128, ctx.getY() + 5);
  doc.text("CHINA (GACC)", cols.cn ?? margin + 156, ctx.getY() + 5);
  ctx.addY(7.5);
}

function renderAnalyteValueCell(
  ctx: PdfRenderContext,
  row: Table1Row,
  x: number,
  midY: number,
  rowFailedAny: boolean
): void {
  const { doc } = ctx;
  const isLegacyRow = !row.printed && row.legacyUnverified;
  doc.setFont("courier", "bold");
  doc.setFontSize(isLegacyRow ? 6.8 : 7.4);
  if (!row.printed) doc.setTextColor(145, 92, 16);
  else if (rowFailedAny) doc.setTextColor(182, 58, 46);
  else if (row.val > 0) doc.setTextColor(38, 26, 20);
  else doc.setTextColor(26, 71, 59);

  if (row.printed) doc.text(formatAnalyteCell(row.val), x, midY);
  else if (isLegacyRow) doc.text(["Legacy result", "unverified"], x, ctx.getY() + 4.2);
  else doc.text("Not Printed", x, midY);
}

function renderResidueMarketCell(
  ctx: PdfRenderContext,
  txt: string,
  x: number,
  midY: number,
  printed: boolean
): void {
  const { doc } = ctx;
  const isFail = txt.includes("FAIL");
  const isUnverified = !printed || txt === "Unverified";
  doc.setFont("courier", isFail ? "bold" : "normal");
  doc.setFontSize(7.2);
  if (isUnverified) doc.setTextColor(107, 87, 75);
  else doc.setTextColor(isFail ? 182 : 26, isFail ? 58 : 71, isFail ? 46 : 59);
  doc.text(txt, x, midY);
}

function renderResidueTableRow(ctx: PdfRenderContext, row: Table1Row, cols: Record<string, number>): void {
  const { doc, margin, contentWidth } = ctx;
  const isLegacyRow = !row.printed && row.legacyUnverified;
  const rowH = isLegacyRow ? 10.2 : 8.2;
  const midY = ctx.getY() + (isLegacyRow ? 5.9 : 5.4);

  doc.setFillColor(250, 246, 240);
  doc.setDrawColor(217, 203, 184);
  doc.rect(margin, ctx.getY(), contentWidth, rowH, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.6);
  doc.setTextColor(38, 26, 20);
  doc.text(row.name, cols.substance ?? margin + 3, midY);

  const rowCells = [
    { txt: row.usa, x: cols.usa ?? margin + 74 },
    { txt: row.eu, x: cols.eu ?? margin + 101 },
    { txt: row.jp, x: cols.jp ?? margin + 128 },
    { txt: row.cn, x: cols.cn ?? margin + 156 },
  ];
  const rowFailedAny = row.isBanned || rowCells.some((c) => c.txt.includes("FAIL"));
  renderAnalyteValueCell(ctx, row, cols.extracted ?? margin + 48, midY, rowFailedAny);

  for (const c of rowCells) renderResidueMarketCell(ctx, c.txt, c.x, midY, row.printed);
  ctx.addY(rowH);
}

function buildEphtRowObservedAndStatus(audit: AuditRunResult) {
  const ephtIssueVerified = hasVerifiedEphtIssueDate(audit);
  const legacyEphtUnknown = isLegacyEphtProvenanceUnknown(audit);
  const ephtReadable = ephtIssueVerified || legacyEphtUnknown;
  const age = audit.extracted.ePhtAgeDays;

  let observed = "Issue date missing or unverified (Doc 04)";
  if (ephtIssueVerified) {
    observed = `Issued ${formatDateHuman(audit.extracted.ephtIssueDate)} vs Harvest ${formatDateHuman(audit.extracted.harvestDate)} (${age} days)`;
  } else if (legacyEphtUnknown) {
    observed = `Legacy stored date ${formatDateHuman(audit.extracted.ephtIssueDate)} (${age} days — provenance unverified)`;
  } else if (
    audit.extracted.harvestDateVerified === false &&
    Boolean(audit.extracted.ephtIssueDate?.trim())
  ) {
    observed = `Issued ${formatDateHuman(audit.extracted.ephtIssueDate)} · Planned harvest date missing (Doc 05)`;
  } else if (audit.extracted.harvestDateVerified === false) {
    observed = "Planned harvest (Doc 05) & e-PHT issue date (Doc 04) missing";
  }

  let status = "PASS";
  if (!ephtReadable) status = "UNVERIFIED";
  else if (age < 0) status = "CHRONOLOGY CONFLICT";
  else if (age > 20) status = `EXPIRED (+${Math.max(0, age - 20)}d)`;
  else if (legacyEphtUnknown) status = "LEGACY UNCONFIRMED";

  return { observed, status };
}

function buildTraceabilityRows(audit: AuditRunResult) {
  const conflictFields = new Set((audit.integrityAlert?.conflicts ?? []).map((c) => c.field.toLowerCase()));
  const claims = audit.extracted.documentClaims ?? [];
  const totalDocs = audit.files.length;
  const farmDocs = claims.filter((c) => Boolean(c.farmId?.trim()) && c.farmIdFromText === true).length;
  const pondDocs = claims.filter((c) => Boolean(c.pondNumber?.trim()) && c.pondFromText === true).length;
  const speciesDocs = claims.filter((c) => Boolean(c.species?.trim()) && c.speciesFromText === true).length;
  const farmCovered = totalDocs > 0 && farmDocs >= totalDocs;
  const pondAndSpeciesCovered = totalDocs > 0 && pondDocs >= totalDocs && speciesDocs >= totalDocs;
  const farmConflict = Array.from(conflictFields).some((f) => f.includes("farm"));
  const pondSpeciesConflict = Array.from(conflictFields).some(
    (f) => f.includes("pond") || f.includes("species")
  );
  const ephtRow = buildEphtRowObservedAndStatus(audit);

  return [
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
      standard: pondAndSpeciesCovered
        ? "100% Match"
        : `P:${pondDocs}/${totalDocs} S:${speciesDocs}/${totalDocs}`,
      status: pondSpeciesConflict ? "MISMATCH" : pondAndSpeciesCovered ? "VERIFIED" : "PARTIAL",
    },
    {
      check: "MPEDA e-PHT Validity Window",
      observed: ephtRow.observed,
      standard: "Max 20 days",
      status: ephtRow.status,
    },
  ];
}

function renderTraceabilityRow(
  ctx: PdfRenderContext,
  r: ReturnType<typeof buildTraceabilityRows>[number]
): void {
  const { doc, pageWidth, margin, contentWidth, ensureSpace } = ctx;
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

  const bad = ["MISMATCH", "EXPIRED", "UNVERIFIED", "CONFLICT"].some((tok) => r.status.includes(tok));
  const warn = r.status.includes("LEGACY") || r.status === "PARTIAL";
  doc.setFont("courier", "bold");
  doc.setFontSize(7.6);
  if (warn) doc.setTextColor(163, 106, 22);
  else doc.setTextColor(bad ? 182 : 26, bad ? 58 : 71, bad ? 46 : 59);
  doc.text(sanitizePdfText(r.status), pageWidth - margin - 3, ctx.getY() + 5, { align: "right" });
  ctx.addY(rowH);
}

/** Renders Table 1 (4-Market Limits) and Table 2 (Cross-Document & e-PHT Validity). */
export function renderPdfResidueAndIntegrityTables(
  ctx: PdfRenderContext,
  audit: AuditRunResult
): { capVal: number; nitroVal: number; mgVal: number; otcVal: number } {
  const { doc, margin, ensureSpace } = ctx;
  const cols = {
    substance: margin + 3,
    extracted: margin + 48,
    usa: margin + 74,
    eu: margin + 101,
    jp: margin + 128,
    cn: margin + 156,
  };
  renderResidueTableHeader(ctx, cols);

  const capVal = getAnalyteValue(audit, "chloramphenicol");
  const nitroVal = getAnalyteValue(audit, "nitrofurans");
  const mgVal = getAnalyteValue(audit, "malachite_green");
  const otcVal = getAnalyteValue(audit, "oxytetracycline");
  const isLegacyZero = audit.extracted.ephtIssueDateVerified === undefined;

  const mkRow = (
    name: string,
    val: number,
    key: string,
    isBanned: boolean,
    limits: [number, number, number, number]
  ): Table1Row => {
    const printed = isAnalytePrinted(audit, key) || val > 0;
    return {
      name,
      val,
      printed,
      legacyUnverified: isLegacyZero && !printed && val === 0,
      isBanned,
      usa: printed ? formatMarketThresholdCell(val, limits[0]) : "Unverified",
      eu: printed ? formatMarketThresholdCell(val, limits[1]) : "Unverified",
      jp: printed ? formatMarketThresholdCell(val, limits[2]) : "Unverified",
      cn: printed ? formatMarketThresholdCell(val, limits[3]) : "Unverified",
    };
  };

  const rows = [
    mkRow("Chloramphenicol (CAP)", capVal, "chloramphenicol", capVal > 0, [0, 0.15, 0, 0]),
    mkRow("Nitrofurans (AOZ/AMOZ)", nitroVal, "nitrofurans", nitroVal > 0, [0, 0.5, 0, 0]),
    mkRow("Malachite Green / LMG", mgVal, "malachite_green", mgVal > 0, [0, 0.5, 0, 0]),
    mkRow("Oxytetracycline (OTC)", otcVal, "oxytetracycline", false, [2000, 100, 200, 100]),
  ];
  for (const row of rows) renderResidueTableRow(ctx, row, cols);

  ctx.addY(6);
  ensureSpace(40);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.2);
  doc.setTextColor(38, 26, 20);
  doc.text("Table 2 - Cross-Document Traceability & MPEDA e-PHT Validity Audit", margin, ctx.getY());
  ctx.addY(3.2);

  for (const row of buildTraceabilityRows(audit)) renderTraceabilityRow(ctx, row);
  return { capVal, nitroVal, mgVal, otcVal };
}
