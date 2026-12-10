/** @module report — Agent 4 compliance trace builder, SHA-256 tamper seal, and dynamic jsPDF certificate generation. */
import type { jsPDF as JsPdfDoc } from "jspdf";
import { buildQualityManagerBrief, type QualityManagerBrief } from "@/lib/guidance/qm-guidance";
import { renderPdfHeaderMetadataAndBanner } from "@/lib/report/report-pdf-banner";
import { renderCertificateVerificationPage } from "@/lib/report/report-pdf-verification";
import {
  computeClientSha256Hex,
  createPdfLayoutContext,
  sanitizePdfText,
  type PdfRenderContext,
  type QaSignOffAttestation,
} from "@/lib/report/report-pdf-helpers";
import { renderPdfResidueAndIntegrityTables } from "@/lib/report/report-pdf-sections";
import { PDF_CARD_TONES, PDF_RGB, drawStyledCardRect, splitPdfLines } from "@/lib/report/report-pdf-theme";
import type { AuditRunResult, QaVisualConfirmation } from "@/types/audit";

interface RenderedFinding {
  severity: "critical" | "warning" | "ok";
  tLines: string[];
  dLines: string[];
  h: number;
}

function buildWrappedFindingPieces(
  doc: JsPdfDoc,
  findings: QualityManagerBrief["findings"],
  boxInnerWidth: number,
  availCardInnerH: number
): RenderedFinding[] {
  const pieces: RenderedFinding[] = [];
  for (const f of findings) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    const tLines = splitPdfLines(doc, sanitizePdfText(`• ${f.title}`), boxInnerWidth);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.8);
    const dLines = splitPdfLines(doc, sanitizePdfText(f.detail), boxInnerWidth - 3);
    const h = tLines.length * 3.8 + dLines.length * 3.7 + 2.5;
    if (h <= availCardInnerH) {
      pieces.push({ severity: f.severity, tLines, dLines, h });
      continue;
    }
    const maxFirst = Math.max(2, Math.floor((availCardInnerH - tLines.length * 3.8 - 2.5) / 3.7));
    const maxCont = Math.max(2, Math.floor((availCardInnerH - 3.8 - 2.5) / 3.7));
    let idx = 0;
    while (idx < dLines.length) {
      const sliceLines = dLines.slice(idx, idx + (idx === 0 ? maxFirst : maxCont));
      const sliceT = idx === 0 ? tLines : [`${tLines[0] ?? "• Finding"} (cont.)`];
      pieces.push({
        severity: f.severity,
        tLines: sliceT,
        dLines: sliceLines,
        h: sliceT.length * 3.8 + sliceLines.length * 3.7 + 2.5,
      });
      idx += sliceLines.length;
    }
  }
  return pieces;
}

function takeFindingCardPageSlice(pieces: RenderedFinding[], startIdx: number, availInner: number) {
  const cardItems: RenderedFinding[] = [];
  let usedInner = 0;
  let fIdx = startIdx;
  while (fIdx < pieces.length) {
    const next = pieces.at(fIdx);
    if (!next || (cardItems.length > 0 && usedInner + next.h > availInner)) break;
    cardItems.push(next);
    usedInner += next.h;
    fIdx++;
  }
  return { cardItems, usedInner, nextIdx: fIdx };
}

function renderFindingCardItem(ctx: PdfRenderContext, item: RenderedFinding, startY: number): number {
  const { doc, margin, boxLeftPad } = ctx;
  let fy = startY;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  const titleColor: readonly [number, number, number] =
    item.severity === "critical"
      ? PDF_RGB.crimsonStrong
      : item.severity === "warning"
        ? PDF_RGB.ochreAltText
        : PDF_RGB.sageText;
  doc.setTextColor(titleColor[0], titleColor[1], titleColor[2]);
  doc.text(item.tLines, margin + boxLeftPad, fy);
  fy += item.tLines.length * 3.8;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.8);
  doc.setTextColor(...PDF_RGB.textPrimary);
  doc.text(item.dLines, margin + boxLeftPad + 3, fy);
  return fy + item.dLines.length * 3.7 + 2.5;
}

function renderFindingsSection(ctx: PdfRenderContext, findings: QualityManagerBrief["findings"]): void {
  const { doc, margin, contentWidth, maxBodyBottomY, contHeaderBarH, ensureSpace } = ctx;
  ctx.addY(6.5);
  const availCardInnerH = Math.max(24, maxBodyBottomY - (contHeaderBarH + 6) - 12);
  const pieces = buildWrappedFindingPieces(doc, findings, ctx.boxInnerWidth, availCardInnerH);

  let fIdx = 0;
  let isFirst = true;
  while (fIdx < pieces.length) {
    const first = pieces.at(fIdx);
    if (!first) break;
    ensureSpace(11 + first.h);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.2);
    doc.setTextColor(...PDF_RGB.textPrimary);
    doc.text(
      isFirst ? "1. What Was Found (Quality Manager Audit Findings)" : "1. What Was Found (Continued)",
      margin,
      ctx.getY()
    );
    ctx.addY(3.2);

    const { cardItems, usedInner, nextIdx } = takeFindingCardPageSlice(
      pieces,
      fIdx,
      maxBodyBottomY - ctx.getY() - 8
    );
    fIdx = nextIdx;
    const cardH = 6 + usedInner + 2;
    drawStyledCardRect(doc, { x: margin, y: ctx.getY(), w: contentWidth, h: cardH });

    let fy = ctx.getY() + 5.5;
    for (const item of cardItems) fy = renderFindingCardItem(ctx, item, fy);
    ctx.addY(cardH + (fIdx < pieces.length ? 4 : 0));
    isFirst = false;
  }
}

function resolveDestinationTone(caseType: QualityManagerBrief["destination"]["caseType"]) {
  if (caseType === "cleared_all") return PDF_CARD_TONES.sage;
  if (caseType === "partial_split") return PDF_CARD_TONES.ochre;
  return PDF_CARD_TONES.crimson;
}

function renderDestinationSection(
  ctx: PdfRenderContext,
  destination: QualityManagerBrief["destination"]
): void {
  const { doc, margin, contentWidth, boxLeftPad, boxInnerWidth, ensureSpace } = ctx;
  ctx.addY(5.5);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.6);
  const destHeadlineLines = splitPdfLines(doc, sanitizePdfText(destination.headline), boxInnerWidth);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.9);
  const eligLines = splitPdfLines(
    doc,
    sanitizePdfText(`Eligible Now: ${destination.eligibleMarketsLabel}`),
    boxInnerWidth
  );
  const blockLines = splitPdfLines(
    doc,
    sanitizePdfText(`Blocked / Held: ${destination.blockedMarketsLabel}`),
    boxInnerWidth
  );
  const expLines = splitPdfLines(doc, sanitizePdfText(destination.explanation), boxInnerWidth);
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
  doc.setTextColor(...PDF_RGB.textPrimary);
  doc.text("2. Where Can This Lot Be Exported? (Destination Guidance)", margin, ctx.getY());
  ctx.addY(3.2);

  const destTone = resolveDestinationTone(destination.caseType);
  drawStyledCardRect(
    doc,
    { x: margin, y: ctx.getY(), w: contentWidth, h: destCardH },
    destTone.bg,
    destTone.border
  );
  let dy = ctx.getY() + 6;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.6);
  doc.setTextColor(...destTone.text);
  doc.text(destHeadlineLines, margin + boxLeftPad, dy);
  dy += destHeadlineLines.length * 4.2 + 1;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.9);
  doc.setTextColor(...PDF_RGB.textPrimary);
  doc.text(eligLines, margin + boxLeftPad, dy);
  dy += eligLines.length * 3.8 + 0.5;
  doc.text(blockLines, margin + boxLeftPad, dy);
  dy += blockLines.length * 3.8 + 1.5;
  doc.setFont("helvetica", "normal");
  doc.text(expLines, margin + boxLeftPad, dy);
  ctx.addY(destCardH + 5.5);
}

function renderNextStepsAndSignOff(
  ctx: PdfRenderContext,
  nextSteps: string[],
  qaSignOff?: QaSignOffAttestation
): void {
  const { doc, margin, contentWidth, boxLeftPad, boxInnerWidth, ensureSpace } = ctx;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  const stepWrapped = nextSteps.map((s, i) =>
    splitPdfLines(doc, sanitizePdfText(`${i + 1}. ${s}`), boxInnerWidth)
  );
  const stepsH = 6 + stepWrapped.reduce((acc, lines) => acc + lines.length * 3.9 + 1.5, 0) + 3;
  ensureSpace(stepsH + 7);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.2);
  doc.setTextColor(...PDF_RGB.textPrimary);
  doc.text("3. Required Next Steps for Quality Manager", margin, ctx.getY());
  ctx.addY(3.2);
  drawStyledCardRect(doc, { x: margin, y: ctx.getY(), w: contentWidth, h: stepsH });
  let sy = ctx.getY() + 5.8;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...PDF_RGB.textPrimary);
  for (const lines of stepWrapped) {
    doc.text(lines, margin + boxLeftPad, sy);
    sy += lines.length * 3.9 + 1.5;
  }
  ctx.addY(stepsH + 5);

  const trimmedReviewer = qaSignOff?.reviewerName?.trim() ?? "";
  const isCountersigned = Boolean(qaSignOff?.attested && trimmedReviewer.length > 0);
  const reviewer = trimmedReviewer || "Pending Licensed Quality Manager Signature";
  const signStatus = isCountersigned ? "ATTESTED & COUNTERSIGNED" : "ADVISORY SCREENING - PENDING QM REVIEW";
  const signDate = isCountersigned
    ? qaSignOff?.attestedAt || new Date().toISOString().slice(0, 10)
    : "____-__-__";
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.4);
  const signLines = splitPdfLines(
    doc,
    sanitizePdfText(
      `Advisory Boundary: Decision-support dossier for licensed Quality Manager / MPEDA / CAA verification before dispatch. QA Reviewer: ${reviewer} · Status: ${signStatus} · Date: ${signDate}`
    ),
    boxInnerWidth
  );
  const signBoxH = 6 + signLines.length * 3.6 + 2.5;
  ensureSpace(signBoxH + 18);
  drawStyledCardRect(doc, { x: margin, y: ctx.getY(), w: contentWidth, h: signBoxH });
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.4);
  doc.setTextColor(...PDF_RGB.textPrimary);
  doc.text("QUALITY MANAGER QA SIGN-OFF & ADVISORY ATTESTATION", margin + boxLeftPad, ctx.getY() + 5);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.4);
  doc.setTextColor(...PDF_RGB.textMuted);
  doc.text(signLines, margin + boxLeftPad, ctx.getY() + 9.2);
  ctx.addY(signBoxH + 5);
}

function buildConfirmationLineChunks(
  doc: JsPdfDoc,
  confirmations: ReadonlyArray<QaVisualConfirmation>,
  boxInnerWidth: number,
  maxCardLines: number
): string[][] {
  const chunks: string[][] = [];
  for (const c of confirmations) {
    const pageLabel = c.page !== null ? `p.${c.page}` : "Unlocated";
    const rawLine = `- ${c.fieldKey} = ${c.value} (Doc 0${c.docSlot}, ${pageLabel} | Confirmed ${c.confirmedAt})`;
    const wrapped = splitPdfLines(doc, sanitizePdfText(rawLine), boxInnerWidth);
    for (let idx = 0; idx < wrapped.length; idx += maxCardLines) {
      chunks.push(wrapped.slice(idx, idx + maxCardLines));
    }
  }
  return chunks;
}

function renderVisualConfirmationsBox(
  ctx: PdfRenderContext,
  confirmations: ReadonlyArray<QaVisualConfirmation>
): void {
  if (confirmations.length === 0) return;
  const {
    doc,
    margin,
    contentWidth,
    boxLeftPad,
    boxInnerWidth,
    maxBodyBottomY,
    contHeaderBarH,
    ensureSpace,
  } = ctx;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.4);
  const maxAvailCardH = Math.max(24, maxBodyBottomY - (contHeaderBarH + 6) - 18);
  const maxLinesPerSlice = Math.max(2, Math.floor((maxAvailCardH - 12) / 3.6));
  const chunks = buildConfirmationLineChunks(doc, confirmations, boxInnerWidth, maxLinesPerSlice);

  let chunkIdx = 0;
  while (chunkIdx < chunks.length) {
    const availH = Math.max(22, maxBodyBottomY - ctx.getY() - 18);
    const sliceChunks: string[][] = [];
    let usedH = 10;
    while (chunkIdx < chunks.length) {
      const next = chunks.at(chunkIdx) ?? [];
      const h = next.length * 3.6 + 1;
      if (sliceChunks.length > 0 && usedH + h > availH) break;
      sliceChunks.push(next);
      usedH += h;
      chunkIdx++;
    }
    const cardH = Math.max(14, usedH + 2);
    ensureSpace(cardH + 14);
    drawStyledCardRect(doc, { x: margin, y: ctx.getY(), w: contentWidth, h: cardH });
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.4);
    doc.setTextColor(...PDF_RGB.textPrimary);
    doc.text(
      sliceChunks.length === chunks.length
        ? "QA VISUAL CONFIRMATIONS"
        : "QA VISUAL CONFIRMATIONS (CONTINUED)",
      margin + boxLeftPad,
      ctx.getY() + 5
    );
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.4);
    doc.setTextColor(...PDF_RGB.textMuted);
    let vy = ctx.getY() + 9.2;
    for (const lines of sliceChunks) {
      doc.text(lines, margin + boxLeftPad, vy);
      vy += lines.length * 3.6 + 1;
    }
    ctx.addY(cardH + 4);
  }
}

async function renderSealAndFooters(
  ctx: PdfRenderContext,
  audit: AuditRunResult,
  verdictLabel: string,
  residues: { capVal: number; nitroVal: number; mgVal: number; otcVal: number }
): Promise<void> {
  const { doc, pageWidth, margin, contentWidth, boxLeftPad, maxBodyBottomY, ensureSpace } = ctx;
  const sealBoxH = 14;
  if (ctx.getY() > 282 - sealBoxH) ensureSpace(maxBodyBottomY + 1);
  const sealY = Math.max(ctx.getY(), 263);
  const sealHash =
    audit.sha256Seal ??
    (await computeClientSha256Hex(
      JSON.stringify({
        id: audit.id,
        lotId: audit.lotId,
        farmId: audit.farmId,
        verdictLabel,
        cap: residues.capVal,
        nitro: residues.nitroVal,
        mg: residues.mgVal,
        otc: residues.otcVal,
        ephtAgeDays: audit.extracted.ePhtAgeDays,
      })
    ));

  drawStyledCardRect(doc, { x: margin, y: sealY, w: contentWidth, h: sealBoxH }, PDF_RGB.surfaceSand);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.4);
  doc.setTextColor(...PDF_RGB.textPrimary);
  doc.text("SHA-256 AUDIT INTEGRITY SEAL", margin + boxLeftPad, sealY + 5.2);
  doc.setFont("courier", "normal");
  doc.setFontSize(7.1);
  doc.setTextColor(...PDF_RGB.textMuted);
  doc.text(sanitizePdfText(sealHash), margin + boxLeftPad, sealY + 10.2);

  renderCertificateVerificationPage(ctx, audit);

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(...PDF_RGB.textMuted);
    doc.text("AquaGate · Verified before the net hits the water.", margin, 287);
    doc.text(
      sanitizePdfText(`Audit Record ID: ${audit.id}   ·   Page ${p} of ${totalPages}`),
      pageWidth - margin,
      287,
      { align: "right" }
    );
  }
}

/**
 * Generates an executive, zero-overflow Pre-Harvest Compliance Certificate PDF with
 * aligned 4-market MRL tables, Quality Manager findings, destination routing,
 * Human QA Sign-Off Attestation, and SHA-256 Integrity Seal.
 * Uses dynamic `import("jspdf")` so `jspdf` is only loaded on demand.
 */
export async function buildAuditPdfDocument(
  audit: AuditRunResult,
  qaSignOff?: QaSignOffAttestation
): Promise<JsPdfDoc> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const ctx = createPdfLayoutContext(doc, audit);
  const verdictLabel =
    audit.verdictLabel ??
    (audit.verdictStatus === "Export Ready"
      ? "CLEARED FOR EXPORT"
      : audit.verdictStatus === "Partially Eligible"
        ? "DELAY HARVEST"
        : "EXPORT BLOCKED");
  renderPdfHeaderMetadataAndBanner(ctx, audit, verdictLabel);
  const residues = renderPdfResidueAndIntegrityTables(ctx, audit);
  const qmBrief = buildQualityManagerBrief(audit);
  renderFindingsSection(ctx, qmBrief.findings);
  renderDestinationSection(ctx, qmBrief.destination);
  renderNextStepsAndSignOff(ctx, qmBrief.nextSteps, qaSignOff);
  const confirmations = qaSignOff?.visualConfirmations ?? audit.visualConfirmations ?? [];
  renderVisualConfirmationsBox(ctx, confirmations);
  await renderSealAndFooters(ctx, audit, verdictLabel, residues);
  return doc;
}

/** Downloads the Pre-Harvest Compliance Certificate PDF for a completed audit run. */
export async function downloadAuditPdfReport(
  audit: AuditRunResult,
  qaSignOff?: QaSignOffAttestation
): Promise<void> {
  const doc = await buildAuditPdfDocument(audit, qaSignOff);
  doc.save(`AquaGate_${audit.lotId}_Compliance_Certificate.pdf`);
}
