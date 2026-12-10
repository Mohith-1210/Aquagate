/**
 * @module report/report-pdf-verification
 * Renders Page 2 cryptographic verification metadata, SHA-256 document hash prefixes,
 * and paginated 76-char wrapped BEGIN/END verification code blocks onto Compliance Certificate PDFs.
 */
import { MANDATORY_DOCS } from "@/lib/extraction/doc-taxonomy";
import { sanitizePdfText, type PdfRenderContext } from "@/lib/report/report-pdf-helpers";
import { PDF_RGB, drawStyledCardRect } from "@/lib/report/report-pdf-theme";
import {
  CERT_MARKER_BEGIN,
  CERT_MARKER_END,
  wrapVerificationCode,
} from "@/lib/security/verification-code-parser";
import type { AuditRunResult } from "@/types/audit";

function renderVerificationHeader(ctx: PdfRenderContext, isContinuation = false): void {
  const { doc, pageWidth, margin, paintWarmCanvas } = ctx;
  doc.addPage();
  paintWarmCanvas();
  doc.setFillColor(...PDF_RGB.headerFill);
  doc.rect(0, 0, pageWidth, 24, "F");
  doc.setTextColor(...PDF_RGB.surfaceCream);
  doc.setFont("times", "normal");
  doc.setFontSize(14);
  doc.text(
    isContinuation
      ? "AquaGate · Cryptographic Certificate Verification (cont.)"
      : "AquaGate · Cryptographic Certificate Verification",
    margin,
    11.5
  );
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.6);
  doc.setTextColor(...PDF_RGB.borderSand);
  doc.text("VERIFY THIS CERTIFICATE AND SOURCE DOCUMENTS AT /verify", margin, 18.2);
}

function drawVerificationHeading(ctx: PdfRenderContext, title: string): void {
  const { doc, margin } = ctx;
  const y = ctx.getY();
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(...PDF_RGB.textPrimary);
  doc.text(sanitizePdfText(title), margin, y);
  ctx.setY(y + 4.5);
}

function renderStatusBannerCard(ctx: PdfRenderContext, signed: boolean): void {
  const { doc, margin, contentWidth, boxLeftPad } = ctx;
  ctx.setY(32);
  drawVerificationHeading(ctx, "Cryptographic Verification Status");
  const y = ctx.getY();

  const statusLabel = signed
    ? "SIGNED (HMAC-SHA256 — verifiable against issuing AquaGate deployment key)"
    : "UNSIGNED (Deployment signing key was not configured when generated)";

  drawStyledCardRect(
    doc,
    { x: margin, y, w: contentWidth, h: 19 },
    signed ? PDF_RGB.sageBg : PDF_RGB.surfaceSand,
    signed ? PDF_RGB.sageBorder : PDF_RGB.borderSand
  );
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.2);
  doc.setTextColor(...PDF_RGB.textPrimary);
  doc.text(sanitizePdfText(`Status: ${statusLabel}`), margin + boxLeftPad, y + 6.2);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.4);
  doc.setTextColor(...PDF_RGB.textMuted);
  doc.text(
    "HMAC covers verdict, lab residues & 5 uploaded document SHA-256 digests. Manual QA sign-off & visual checks remain advisory.",
    margin + boxLeftPad,
    y + 13.5
  );
  ctx.setY(y + 24);
}

function renderSlotHashesCard(ctx: PdfRenderContext, hashes: ReadonlyArray<string>): void {
  const { doc, margin, contentWidth, boxLeftPad } = ctx;
  drawVerificationHeading(ctx, "Source Document SHA-256 Previews (Slots 01–05)");
  const y = ctx.getY();

  drawStyledCardRect(doc, { x: margin, y, w: contentWidth, h: 32 }, PDF_RGB.surfaceCream);
  doc.setFont("courier", "normal");
  doc.setFontSize(7.8);
  doc.setTextColor(...PDF_RGB.textPrimary);
  for (let i = 0; i < MANDATORY_DOCS.length; i++) {
    const spec = MANDATORY_DOCS.at(i);
    const hashPrefix = (hashes.at(i) ?? "unavailable").slice(0, 12);
    const label = spec ? `${spec.num} ${spec.shortLabel}` : `0${i + 1}`;
    doc.text(
      sanitizePdfText(`${label.padEnd(32, " ")} sha256:${hashPrefix}`),
      margin + boxLeftPad,
      y + 6 + i * 5.2
    );
  }
  ctx.setY(y + 38);
}

function renderCodeSliceCard(ctx: PdfRenderContext, lines: ReadonlyArray<string>): void {
  const { doc, margin, contentWidth, boxLeftPad } = ctx;
  const lineH = 3.8;
  const y = ctx.getY();
  const cardH = Math.max(16, lines.length * lineH + 8);
  drawStyledCardRect(doc, { x: margin, y, w: contentWidth, h: cardH }, PDF_RGB.surfaceSand);
  doc.setFont("courier", "normal");
  doc.setFontSize(7.2);
  doc.setTextColor(...PDF_RGB.textPrimary);
  for (let idx = 0; idx < lines.length; idx++) {
    doc.text(lines.at(idx) ?? "", margin + boxLeftPad, y + 6 + idx * lineH);
  }
  ctx.setY(y + cardH + 4);
}

function renderVerificationCodeBlockCard(ctx: PdfRenderContext, code: string): void {
  const lineH = 3.8;
  const paddingMm = 10;
  const wrappedLines = wrapVerificationCode(code, 76).split("\n");
  const allCodeLines = [CERT_MARKER_BEGIN, ...wrappedLines, CERT_MARKER_END];

  drawVerificationHeading(ctx, "Machine-Readable Verification Code");

  let cursor = 0;
  let pageChunk = 0;
  while (cursor < allCodeLines.length) {
    if (pageChunk > 0) {
      renderVerificationHeader(ctx, true);
      ctx.setY(32);
      drawVerificationHeading(ctx, "Machine-Readable Verification Code (cont.)");
    }
    const availableMm = Math.max(24, ctx.maxBodyBottomY - ctx.getY() - paddingMm);
    const maxLinesPerPage = Math.max(4, Math.floor(availableMm / lineH));
    const slice = allCodeLines.slice(cursor, cursor + maxLinesPerPage);
    renderCodeSliceCard(ctx, slice);
    cursor += slice.length;
    pageChunk += 1;
  }
}

/** Appends Page 2 verification block (paginating long codes cleanly) and embeds code in PDF keywords metadata. */
export function renderCertificateVerificationPage(ctx: PdfRenderContext, audit: AuditRunResult): void {
  const cert = audit.certificate;
  if (!cert?.code) return;

  ctx.doc.setProperties({
    title: sanitizePdfText(`AquaGate Compliance Certificate — ${audit.lotId}`),
    subject: "Pre-Harvest Antimicrobial & Export Compliance Verification Certificate",
    keywords: cert.code,
    creator: "AquaGate Compliance Engine",
  });

  renderVerificationHeader(ctx, false);
  renderStatusBannerCard(ctx, cert.signed);
  renderSlotHashesCard(ctx, audit.documentSha256 ?? []);
  renderVerificationCodeBlockCard(ctx, cert.code);
}
