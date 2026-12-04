import { jsPDF } from "jspdf";
import type { AuditRunResult } from "@/types/audit";

/**
 * Generates a single-page editorial PDF compliance dossier using jsPDF.
 */
export function downloadAuditPdfReport(audit: AuditRunResult): void {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 16;
  const contentWidth = pageWidth - margin * 2;

  // Warm paper background strip
  doc.setFillColor(244, 237, 226);
  doc.rect(0, 0, pageWidth, 297, "F");

  // Top Espresso Header Bar
  doc.setFillColor(38, 26, 20);
  doc.rect(0, 0, pageWidth, 28, "F");

  doc.setTextColor(250, 246, 240);
  doc.setFont("times", "normal");
  doc.setFontSize(22);
  doc.text("AquaGate", margin, 14);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(217, 203, 184);
  doc.text("PRE-HARVEST ANTIBIOTIC & MPEDA/SHAPHARI COMPLIANCE DOSSIER", margin, 21);

  doc.setFont("courier", "bold");
  doc.setFontSize(9);
  doc.setTextColor(217, 93, 57);
  doc.text(audit.lotId, pageWidth - margin, 14, { align: "right" });
  doc.setTextColor(217, 203, 184);
  doc.text(audit.timestamp, pageWidth - margin, 21, { align: "right" });

  // Metadata Box
  let y = 36;
  doc.setFillColor(250, 246, 240);
  doc.setDrawColor(217, 203, 184);
  doc.roundedRect(margin, y, contentWidth, 28, 2, 2, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(107, 87, 75);
  doc.text("CAA FARM ID", margin + 5, y + 7);
  doc.text("e-PHT AGE", margin + 62, y + 7);
  doc.text("HARVEST DATE", margin + 104, y + 7);
  doc.text("DATA PROVENANCE", margin + 144, y + 7);

  doc.setFont("courier", "bold");
  doc.setFontSize(10);
  doc.setTextColor(38, 26, 20);
  doc.text(audit.farmId, margin + 5, y + 14);
  doc.text(`${audit.extracted.ePhtAgeDays} days (20d cap)`, margin + 62, y + 14);
  doc.text(audit.extracted.harvestDate, margin + 104, y + 14);
  doc.text(
    audit.extracted.extractionSource === "gemini-2.5-flash"
      ? "Gemini 2.5 Flash"
      : "Document Parser",
    margin + 144,
    y + 14
  );

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(107, 87, 75);
  const filesText = `Attached Dossier: ${audit.files.join(", ") || "Text submission"}`;
  doc.text(doc.splitTextToSize(filesText, contentWidth - 10), margin + 5, y + 22);

  // Verdict Banner
  y += 35;
  const rgbMap = {
    sage: { bg: [231, 242, 238] as const, border: [46, 111, 94] as const, text: [26, 71, 59] as const },
    ochre: { bg: [251, 241, 225] as const, border: [200, 132, 32] as const, text: [110, 70, 10] as const },
    crimson: { bg: [251, 234, 232] as const, border: [182, 58, 46] as const, text: [122, 32, 23] as const },
  }[audit.tone];

  doc.setFillColor(rgbMap.bg[0], rgbMap.bg[1], rgbMap.bg[2]);
  doc.setDrawColor(rgbMap.border[0], rgbMap.border[1], rgbMap.border[2]);
  const summaryLines = doc.splitTextToSize(audit.summary, contentWidth - 10);
  const bannerHeight = 16 + summaryLines.length * 4.5;
  doc.roundedRect(margin, y, contentWidth, bannerHeight, 2, 2, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(rgbMap.text[0], rgbMap.text[1], rgbMap.text[2]);
  doc.text(audit.header, margin + 5, y + 8);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(summaryLines, margin + 5, y + 14);

  // 4-Country MRL Table
  y += bannerHeight + 8;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(38, 26, 20);
  doc.text("Destination Market MRL & Eligibility Matrix", margin, y);

  y += 4;
  doc.setFillColor(237, 227, 212);
  doc.setDrawColor(217, 203, 184);
  doc.rect(margin, y, contentWidth, 8, "FD");
  doc.setFontSize(8.5);
  doc.setTextColor(107, 87, 75);
  doc.text("MARKET", margin + 4, y + 5.5);
  doc.text("STATUS", margin + 44, y + 5.5);
  doc.text("MEASURED", margin + 72, y + 5.5);
  doc.text("LEGAL LIMIT", margin + 104, y + 5.5);
  doc.text("RULE CITATION", margin + 134, y + 5.5);

  y += 8;
  for (const m of audit.markets) {
    doc.setFillColor(250, 246, 240);
    doc.rect(margin, y, contentWidth, 10, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(38, 26, 20);
    doc.text(m.name, margin + 4, y + 6.5);

    const mColor =
      m.status === "Pass" ? [26, 71, 59] : m.status === "Delay" ? [110, 70, 10] : [122, 32, 23];
    doc.setTextColor(mColor[0], mColor[1], mColor[2]);
    doc.text(m.status.toUpperCase(), margin + 44, y + 6.5);

    doc.setFont("courier", "normal");
    doc.setTextColor(38, 26, 20);
    doc.text(m.measured, margin + 72, y + 6.5);
    doc.text(m.limit, margin + 104, y + 6.5);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(107, 87, 75);
    doc.text(doc.splitTextToSize(m.reason, 44)[0] ?? m.reason, margin + 134, y + 6.5);
    y += 10;
  }

  // Optional Integrity Alert or Safe Harvest Timeline
  if (audit.integrityAlert?.detected && y < 230) {
    y += 5;
    doc.setFillColor(251, 234, 232);
    doc.setDrawColor(182, 58, 46);
    const conflictText = `INTEGRITY MISMATCH: ${audit.integrityAlert.conflicts.map((c) => c.details).join(" | ")}`;
    const cLines = doc.splitTextToSize(conflictText, contentWidth - 8);
    const cH = 5 + cLines.length * 4;
    doc.rect(margin, y, contentWidth, cH, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.2);
    doc.setTextColor(122, 32, 23);
    doc.text(cLines, margin + 4, y + 4.8);
    y += cH + 2;
  } else if (audit.safeHarvestTimeline?.required && y < 230) {
    y += 5;
    doc.setFillColor(251, 241, 225);
    doc.setDrawColor(200, 132, 32);
    const t = audit.safeHarvestTimeline;
    const timelineStr = `SAFE HARVEST TIMELINE (${t.drugName}): Applied ${t.drugAppliedDate} -> Withdrawal Complete ${t.withdrawalCompleteDate} -> Book e-PHT ${t.earliestEphtBookingDate} -> Earliest Safe Harvest ${t.earliestSafeHarvestDate}`;
    const tLines = doc.splitTextToSize(timelineStr, contentWidth - 8);
    const tH = 5 + tLines.length * 4;
    doc.rect(margin, y, contentWidth, tH, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.2);
    doc.setTextColor(110, 70, 10);
    doc.text(tLines, margin + 4, y + 4.8);
    y += tH + 2;
  }

  // 4-Agent Verification Trace Summary
  y += 9;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(38, 26, 20);
  doc.text("4-Agent Deterministic Verification Trace", margin, y);
  y += 4;

  for (const st of audit.steps) {
    const lines = doc.splitTextToSize(`${st.agent}: ${st.detail}`, contentWidth - 10);
    const boxH = 5 + lines.length * 4.2;
    doc.setFillColor(250, 246, 240);
    doc.setDrawColor(217, 203, 184);
    doc.rect(margin, y, contentWidth, boxH, "FD");
    doc.setFont("courier", "normal");
    doc.setFontSize(8.2);
    doc.setTextColor(38, 26, 20);
    doc.text(lines, margin + 4, y + 5.2);
    y += boxH + 2;
  }

  // Page Citations & Footer
  if (audit.extracted.pageCitations.length > 0 && y < 258) {
    y += 4;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(38, 26, 20);
    doc.text("Extracted PDF Evidence Citations", margin, y);
    y += 4.5;
    doc.setFont("courier", "normal");
    doc.setFontSize(8);
    doc.setTextColor(107, 87, 75);
    for (const cit of audit.extracted.pageCitations.slice(0, 4)) {
      doc.text(`• ${cit}`, margin + 2, y);
      y += 4.2;
    }
  }

  doc.setDrawColor(217, 203, 184);
  doc.line(margin, 281, pageWidth - margin, 281);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(107, 87, 75);
  doc.text("AquaGate · Verified before the net hits the water.", margin, 287);
  doc.text(
    audit.preventedLossInrCr > 0
      ? `Estimated rejection exposure flagged: ~INR ${audit.preventedLossInrCr.toFixed(2)} Cr`
      : "Status: Cleared for Export Packing",
    pageWidth - margin,
    287,
    { align: "right" }
  );

  doc.save(`AquaGate_${audit.lotId}_Report.pdf`);
}
