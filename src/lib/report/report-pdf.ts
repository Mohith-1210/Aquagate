/** @module report — Agent 4 compliance trace builder, SHA-256 tamper seal, and dynamic jsPDF certificate generation. */
import type { jsPDF as JsPdfDoc } from "jspdf";
import { buildQualityManagerBrief } from "@/lib/guidance/qm-guidance";
import {
  computeClientSha256Hex,
  createPdfLayoutContext,
  sanitizePdfText,
  type QaSignOffAttestation,
} from "@/lib/report/report-pdf-helpers";
import {
  renderPdfHeaderMetadataAndBanner,
  renderPdfResidueAndIntegrityTables,
} from "@/lib/report/report-pdf-sections";
import type { AuditRunResult } from "@/types/audit";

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
  const {
    pageWidth,
    margin,
    contentWidth,
    boxLeftPad,
    boxInnerWidth,
    maxBodyBottomY,
    contHeaderBarH,
    ensureSpace,
  } = ctx;

  const verdictLabel =
    audit.verdictLabel ??
    (audit.verdictStatus === "Export Ready"
      ? "CLEARED FOR EXPORT"
      : audit.verdictStatus === "Partially Eligible"
        ? "DELAY HARVEST"
        : "EXPORT BLOCKED");

  renderPdfHeaderMetadataAndBanner(ctx, audit, verdictLabel);
  const { capVal, nitroVal, mgVal, otcVal } = renderPdfResidueAndIntegrityTables(ctx, audit);

  // 1) WHAT WAS FOUND
  const qmBrief = buildQualityManagerBrief(audit);
  ctx.addY(6.5);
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
    const tLines = doc.splitTextToSize(sanitizePdfText(`• ${f.title}`), boxInnerWidth) as string[];
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.8);
    const dLines = doc.splitTextToSize(sanitizePdfText(f.detail), boxInnerWidth - 3) as string[];
    return { severity: f.severity, tLines, dLines, h: tLines.length * 3.8 + dLines.length * 3.7 + 2.5 };
  });

  const findingPieces: RenderedFinding[] = [];
  for (const item of rawFindings) {
    if (item.h <= availCardInnerH) {
      findingPieces.push(item);
      continue;
    }
    const maxDetailFirst = Math.max(2, Math.floor((availCardInnerH - item.tLines.length * 3.8 - 2.5) / 3.7));
    const maxDetailCont = Math.max(2, Math.floor((availCardInnerH - 3.8 - 2.5) / 3.7));
    let idx = 0;
    while (idx < item.dLines.length) {
      const sliceLines = item.dLines.slice(idx, idx + (idx === 0 ? maxDetailFirst : maxDetailCont));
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
    ensureSpace(11 + firstPiece.h);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.2);
    doc.setTextColor(38, 26, 20);
    doc.text(
      isFirstFindingCard
        ? "1. What Was Found (Quality Manager Audit Findings)"
        : "1. What Was Found (Continued)",
      margin,
      ctx.getY()
    );
    ctx.addY(3.2);

    const availInner = maxBodyBottomY - ctx.getY() - 8;
    const cardItems: RenderedFinding[] = [];
    let usedInner = 0;
    while (fIdx < findingPieces.length) {
      const next = findingPieces.at(fIdx);
      if (!next) break;
      if (cardItems.length > 0 && usedInner + next.h > availInner) break;
      cardItems.push(next);
      usedInner += next.h;
      fIdx++;
    }

    const cardH = 6 + usedInner + 2;
    doc.setFillColor(250, 246, 240);
    doc.setDrawColor(217, 203, 184);
    doc.roundedRect(margin, ctx.getY(), contentWidth, cardH, 2, 2, "FD");

    let fy = ctx.getY() + 5.5;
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
    ctx.addY(cardH + (fIdx < findingPieces.length ? 4 : 0));
    isFirstFindingCard = false;
  }

  // 2) DESTINATION GUIDANCE
  ctx.addY(5.5);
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
  doc.text("2. Where Can This Lot Be Exported? (Destination Guidance)", margin, ctx.getY());
  ctx.addY(3.2);

  const destTone =
    qmBrief.destination.caseType === "cleared_all"
      ? { bg: [231, 242, 238] as const, border: [46, 111, 94] as const, head: [26, 71, 59] as const }
      : qmBrief.destination.caseType === "partial_split"
        ? { bg: [251, 241, 225] as const, border: [200, 132, 32] as const, head: [110, 70, 10] as const }
        : { bg: [251, 234, 232] as const, border: [182, 58, 46] as const, head: [122, 32, 23] as const };

  doc.setFillColor(destTone.bg[0], destTone.bg[1], destTone.bg[2]);
  doc.setDrawColor(destTone.border[0], destTone.border[1], destTone.border[2]);
  doc.roundedRect(margin, ctx.getY(), contentWidth, destCardH, 2, 2, "FD");
  let dy = ctx.getY() + 6;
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
  ctx.addY(destCardH + 5.5);

  // 3) REQUIRED NEXT STEPS
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  const stepWrapped = qmBrief.nextSteps.map(
    (step, idx) => doc.splitTextToSize(sanitizePdfText(`${idx + 1}. ${step}`), boxInnerWidth) as string[]
  );
  const stepsH = 6 + stepWrapped.reduce((acc, lines) => acc + lines.length * 3.9 + 1.5, 0) + 3;
  ensureSpace(stepsH + 7);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.2);
  doc.setTextColor(38, 26, 20);
  doc.text("3. Required Next Steps for Quality Manager", margin, ctx.getY());
  ctx.addY(3.2);
  doc.setFillColor(250, 246, 240);
  doc.setDrawColor(217, 203, 184);
  doc.roundedRect(margin, ctx.getY(), contentWidth, stepsH, 2, 2, "FD");
  let sy = ctx.getY() + 5.8;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(38, 26, 20);
  for (const lines of stepWrapped) {
    doc.text(lines, margin + boxLeftPad, sy);
    sy += lines.length * 3.9 + 1.5;
  }
  ctx.addY(stepsH + 5);

  // 4) HUMAN-IN-THE-LOOP QUALITY MANAGER QA SIGN-OFF & ADVISORY BOUNDARY
  const trimmedReviewer = qaSignOff?.reviewerName?.trim() ?? "";
  const isCountersigned = Boolean(qaSignOff?.attested && trimmedReviewer.length > 0);
  const reviewer = trimmedReviewer || "Pending Licensed Quality Manager Signature";
  const signStatus = isCountersigned ? "ATTESTED & COUNTERSIGNED" : "ADVISORY SCREENING - PENDING QM REVIEW";
  const signDate = isCountersigned
    ? qaSignOff?.attestedAt || new Date().toISOString().slice(0, 10)
    : "____-__-__";
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.4);
  const signLines = doc.splitTextToSize(
    sanitizePdfText(
      `Advisory Boundary: Decision-support dossier for licensed Quality Manager / MPEDA / CAA verification before dispatch. QA Reviewer: ${reviewer} · Status: ${signStatus} · Date: ${signDate}`
    ),
    boxInnerWidth
  ) as string[];
  const signBoxH = 6 + signLines.length * 3.6 + 2.5;
  ensureSpace(signBoxH + 18);
  doc.setFillColor(250, 246, 240);
  doc.setDrawColor(217, 203, 184);
  doc.roundedRect(margin, ctx.getY(), contentWidth, signBoxH, 2, 2, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.4);
  doc.setTextColor(38, 26, 20);
  doc.text("QUALITY MANAGER QA SIGN-OFF & ADVISORY ATTESTATION", margin + boxLeftPad, ctx.getY() + 5);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.4);
  doc.setTextColor(107, 87, 75);
  doc.text(signLines, margin + boxLeftPad, ctx.getY() + 9.2);
  ctx.addY(signBoxH + 5);

  // SHA-256 INTEGRITY SEAL BOX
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
        cap: capVal,
        nitro: nitroVal,
        mg: mgVal,
        otc: otcVal,
        ephtAgeDays: audit.extracted.ePhtAgeDays,
      })
    ));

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
export async function downloadAuditPdfReport(
  audit: AuditRunResult,
  qaSignOff?: QaSignOffAttestation
): Promise<void> {
  const doc = await buildAuditPdfDocument(audit, qaSignOff);
  doc.save(`AquaGate_${audit.lotId}_Compliance_Certificate.pdf`);
}
