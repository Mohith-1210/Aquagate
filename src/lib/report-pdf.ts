import { jsPDF } from "jspdf";
import type { AuditRunResult } from "@/types/audit";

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

function getAnalyteValue(audit: AuditRunResult, key: string): number {
  const hit = audit.extracted.labAnalytesUgKg.find((a) => a.key === key);
  if (hit) return hit.measuredUgKg;
  if (key === "nitrofurans") {
    return audit.extracted.labAnalytesUgKg.find((a) => a.key === "aoz")?.measuredUgKg ?? 0;
  }
  return 0;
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
 * Generates an accurate, audit-grade Compliance Certificate PDF using REAL extracted
 * residue measurements, 4-market regulatory comparison, cross-document integrity & e-PHT
 * validity, remediation / safe harvest guidance, and a SHA-256 Audit Integrity Seal.
 */
export async function downloadAuditPdfReport(audit: AuditRunResult): Promise<void> {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 15;
  const contentWidth = pageWidth - margin * 2;

  const verdictLabel =
    audit.verdictLabel ??
    (audit.verdictStatus === "Export Ready"
      ? "CLEARED FOR EXPORT"
      : audit.verdictStatus === "Partially Eligible"
        ? "DELAY HARVEST"
        : "EXPORT BLOCKED");

  // Warm paper canvas
  doc.setFillColor(244, 237, 226);
  doc.rect(0, 0, pageWidth, 297, "F");

  // Espresso Top Header Banner
  doc.setFillColor(38, 26, 20);
  doc.rect(0, 0, pageWidth, 28, "F");

  doc.setTextColor(250, 246, 240);
  doc.setFont("times", "normal");
  doc.setFontSize(20);
  doc.text("AquaGate · Pre-Harvest Compliance Certificate", margin, 13.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(217, 203, 184);
  doc.text("AUTONOMOUS CAA / MPEDA / MULTI-MARKET EXPORT ELIGIBILITY DOSSIER", margin, 20.5);

  // Verdict Pill in header right
  const badgeColors =
    audit.tone === "sage"
      ? { bg: [46, 111, 94] as const, fg: [250, 246, 240] as const }
      : audit.tone === "ochre"
        ? { bg: [200, 132, 32] as const, fg: [250, 246, 240] as const }
        : { bg: [182, 58, 46] as const, fg: [250, 246, 240] as const };

  doc.setFillColor(badgeColors.bg[0], badgeColors.bg[1], badgeColors.bg[2]);
  doc.roundedRect(pageWidth - margin - 58, 6.5, 58, 9, 2, 2, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(badgeColors.fg[0], badgeColors.fg[1], badgeColors.fg[2]);
  doc.text(verdictLabel.slice(0, 28), pageWidth - margin - 29, 12.2, { align: "center" });

  doc.setFont("courier", "normal");
  doc.setFontSize(8);
  doc.setTextColor(217, 203, 184);
  doc.text(audit.timestamp, pageWidth - margin, 22, { align: "right" });

  // Lot Identification & Metadata Grid
  let y = 34;
  doc.setFillColor(250, 246, 240);
  doc.setDrawColor(217, 203, 184);
  doc.roundedRect(margin, y, contentWidth, 24, 2, 2, "FD");

  const metaCols = [
    { label: "LOT ID", val: audit.lotId, x: margin + 4 },
    { label: "CAA FARM ID", val: audit.farmId, x: margin + 44 },
    { label: "POND / SPECIES", val: `${audit.extracted.pondNumber} · ${audit.extracted.species.split(" ").pop() ?? "vannamei"}`, x: margin + 88 },
    { label: "QUANTITY", val: `${audit.extracted.tonnageMt.toFixed(1)} MT`, x: margin + 134 },
    { label: "HARVEST DATE", val: audit.extracted.harvestDate, x: margin + 156 },
  ];

  for (const col of metaCols) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(107, 87, 75);
    doc.text(col.label, col.x, y + 6.5);
    doc.setFont("courier", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(38, 26, 20);
    doc.text(String(col.val).slice(0, 22), col.x, y + 12.5);
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(107, 87, 75);
  doc.text(
    doc.splitTextToSize(`Audited Records (${audit.files.length}): ${audit.files.join(", ")}`, contentWidth - 8)[0] ?? "",
    margin + 4,
    y + 19.5
  );

  // Summary Banner
  y += 28;
  const bannerTone =
    audit.tone === "sage"
      ? { bg: [231, 242, 238] as const, border: [46, 111, 94] as const, text: [26, 71, 59] as const }
      : audit.tone === "ochre"
        ? { bg: [251, 241, 225] as const, border: [200, 132, 32] as const, text: [110, 70, 10] as const }
        : { bg: [251, 234, 232] as const, border: [182, 58, 46] as const, text: [122, 32, 23] as const };

  const summaryLines = doc.splitTextToSize(audit.summary, contentWidth - 8);
  const bannerH = 14 + summaryLines.length * 4.2;
  doc.setFillColor(bannerTone.bg[0], bannerTone.bg[1], bannerTone.bg[2]);
  doc.setDrawColor(bannerTone.border[0], bannerTone.border[1], bannerTone.border[2]);
  doc.roundedRect(margin, y, contentWidth, bannerH, 2, 2, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(bannerTone.text[0], bannerTone.text[1], bannerTone.text[2]);
  doc.text(doc.splitTextToSize(audit.header, contentWidth - 8)[0] ?? audit.header, margin + 4, y + 7);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(summaryLines, margin + 4, y + 12.5);

  // TABLE 1: Extracted Residue Analysis vs 4-Market Limits
  y += bannerH + 7;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(38, 26, 20);
  doc.text("Table 1 — Extracted Residue Analysis vs 4-Market Statutory Limits (µg/kg)", margin, y);

  y += 3.5;
  doc.setFillColor(237, 227, 212);
  doc.setDrawColor(217, 203, 184);
  doc.rect(margin, y, contentWidth, 7.5, "FD");
  doc.setFontSize(7.2);
  doc.setTextColor(107, 87, 75);
  doc.text("SUBSTANCE", margin + 3, y + 5);
  doc.text("EXTRACTED", margin + 45, y + 5);
  doc.text("USA (FDA)", margin + 73, y + 5);
  doc.text("EU (EFSA)", margin + 101, y + 5);
  doc.text("JAPAN (MHLW)", margin + 129, y + 5);
  doc.text("CHINA (GACC)", margin + 157, y + 5);

  const capVal = getAnalyteValue(audit, "chloramphenicol");
  const nitroVal = getAnalyteValue(audit, "nitrofurans");
  const mgVal = getAnalyteValue(audit, "malachite_green");
  const otcVal = getAnalyteValue(audit, "oxytetracycline");

  const table1Rows = [
    {
      name: "Chloramphenicol (CAP)",
      val: capVal,
      usa: formatMarketThresholdCell(capVal, 0),
      eu: formatMarketThresholdCell(capVal, 0.15),
      jp: formatMarketThresholdCell(capVal, 0),
      cn: formatMarketThresholdCell(capVal, 0),
    },
    {
      name: "Nitrofurans (AOZ/AMOZ)",
      val: nitroVal,
      usa: formatMarketThresholdCell(nitroVal, 0),
      eu: formatMarketThresholdCell(nitroVal, 0.5),
      jp: formatMarketThresholdCell(nitroVal, 0),
      cn: formatMarketThresholdCell(nitroVal, 0),
    },
    {
      name: "Malachite Green / LMG",
      val: mgVal,
      usa: formatMarketThresholdCell(mgVal, 0),
      eu: formatMarketThresholdCell(mgVal, 0.5),
      jp: formatMarketThresholdCell(mgVal, 0),
      cn: formatMarketThresholdCell(mgVal, 0),
    },
    {
      name: "Oxytetracycline (OTC)",
      val: otcVal,
      usa: formatMarketThresholdCell(otcVal, 2000),
      eu: formatMarketThresholdCell(otcVal, 100),
      jp: formatMarketThresholdCell(otcVal, 200),
      cn: formatMarketThresholdCell(otcVal, 100),
    },
  ];

  y += 7.5;
  for (const row of table1Rows) {
    doc.setFillColor(250, 246, 240);
    doc.setDrawColor(217, 203, 184);
    doc.rect(margin, y, contentWidth, 8.5, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.8);
    doc.setTextColor(38, 26, 20);
    doc.text(row.name, margin + 3, y + 5.6);

    doc.setFont("courier", "bold");
    doc.setTextColor(row.val > 0 ? 182 : 26, row.val > 0 ? 58 : 71, row.val > 0 ? 46 : 59);
    doc.text(formatAnalyteCell(row.val), margin + 45, y + 5.6);

    const cells = [
      { txt: row.usa, x: margin + 73 },
      { txt: row.eu, x: margin + 101 },
      { txt: row.jp, x: margin + 129 },
      { txt: row.cn, x: margin + 157 },
    ];
    for (const c of cells) {
      const isFail = c.txt.includes("FAIL");
      doc.setFont("courier", isFail ? "bold" : "normal");
      doc.setTextColor(isFail ? 182 : 26, isFail ? 58 : 71, isFail ? 46 : 59);
      doc.text(c.txt, c.x, y + 5.6);
    }
    y += 8.5;
  }

  // TABLE 2: Cross-Document Integrity & MPEDA e-PHT Validity
  y += 6;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(38, 26, 20);
  doc.text("Table 2 — Cross-Document Integrity & MPEDA e-PHT Validity Audit", margin, y);

  y += 3.5;
  const conflictFields = new Set(
    (audit.integrityAlert?.conflicts ?? []).map((c) => c.field.toLowerCase())
  );
  const ephtValid = audit.extracted.ePhtAgeDays <= 20 && audit.extracted.ePhtAgeDays >= 0;

  const table2Rows = [
    {
      check: "CAA Farm ID Match",
      observed: audit.farmId,
      standard: "100% Dossier Match",
      status: Array.from(conflictFields).some((f) => f.includes("farm")) ? "MISMATCH" : "VERIFIED",
    },
    {
      check: "Pond ID & Species Match",
      observed: `${audit.extracted.pondNumber} · ${audit.extracted.species}`,
      standard: "100% Dossier Match",
      status: Array.from(conflictFields).some((f) => f.includes("pond") || f.includes("species"))
        ? "MISMATCH"
        : "VERIFIED",
    },
    {
      check: "MPEDA e-PHT Validity Window",
      observed: `Issued ${audit.extracted.ephtIssueDate} vs Harvest ${audit.extracted.harvestDate} = ${audit.extracted.ePhtAgeDays} days`,
      standard: "Max 20 days",
      status: ephtValid ? "PASS" : `EXPIRED (+${Math.max(0, audit.extracted.ePhtAgeDays - 20)}d)`,
    },
  ];

  for (const r of table2Rows) {
    doc.setFillColor(250, 246, 240);
    doc.setDrawColor(217, 203, 184);
    doc.rect(margin, y, contentWidth, 8.5, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.8);
    doc.setTextColor(38, 26, 20);
    doc.text(r.check, margin + 3, y + 5.6);

    doc.setFont("courier", "normal");
    doc.text(doc.splitTextToSize(r.observed, 76)[0] ?? r.observed, margin + 52, y + 5.6);
    doc.setTextColor(107, 87, 75);
    doc.text(r.standard, margin + 130, y + 5.6);

    const bad = r.status.includes("MISMATCH") || r.status.includes("EXPIRED");
    doc.setFont("courier", "bold");
    doc.setTextColor(bad ? 182 : 26, bad ? 58 : 71, bad ? 46 : 59);
    doc.text(r.status, pageWidth - margin - 3, y + 5.6, { align: "right" });
    y += 8.5;
  }

  // Remediation / Safe Harvest Guidance & Evidence Summary
  y += 6;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(38, 26, 20);
  doc.text("Remediation / Safe Harvest Guidance & Evidence Summary", margin, y);
  y += 3.5;

  const guidanceText = audit.safeHarvestTimeline?.required
    ? `SAFE HARVEST HOLD (${audit.safeHarvestTimeline.drugName}): Applied ${audit.safeHarvestTimeline.drugAppliedDate} -> ${audit.safeHarvestTimeline.withdrawalDays}d withdrawal clears ${audit.safeHarvestTimeline.withdrawalCompleteDate} -> Earliest Safe Harvest ${audit.safeHarvestTimeline.earliestSafeHarvestDate} (${audit.safeHarvestTimeline.daysShort}d delay).`
    : audit.verdictLabel === "EXPORT BLOCKED"
      ? "PERMANENT EXPORT BLOCK: Zero-tolerance India CAA banned substance detected. Do NOT harvest or blend this pond for export packing."
      : audit.verdictLabel === "HOLD — RE-CERTIFICATION REQUIRED"
        ? "RE-CERTIFICATION REQUIRED: Obtain a fresh MPEDA e-PHT certificate (≤ 20 days prior to harvest) and resolve any farm/pond document discrepancies."
        : "CLEARED FOR EXPORT: Proceed with pre-harvest dispatch under MPEDA/EIC export health certification.";

  const guidanceLines = doc.splitTextToSize(guidanceText, contentWidth - 8);
  const traceLines = audit.steps.map((s) => `• ${s.agent}: ${s.detail}`);
  const boxH = 8 + guidanceLines.length * 4 + Math.min(4, traceLines.length) * 4.5;

  doc.setFillColor(250, 246, 240);
  doc.setDrawColor(217, 203, 184);
  doc.rect(margin, y, contentWidth, boxH, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(38, 26, 20);
  doc.text(guidanceLines, margin + 4, y + 5.5);

  let traceY = y + 6.5 + guidanceLines.length * 4;
  doc.setFont("courier", "normal");
  doc.setFontSize(7.4);
  doc.setTextColor(107, 87, 75);
  for (const line of traceLines.slice(0, 4)) {
    doc.text(doc.splitTextToSize(line, contentWidth - 8)[0] ?? line, margin + 4, traceY);
    traceY += 4.3;
  }

  // SHA-256 Audit Integrity Seal Footer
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
  doc.rect(margin, 266, contentWidth, 13, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(38, 26, 20);
  doc.text("SHA-256 AUDIT INTEGRITY SEAL", margin + 3, 271);
  doc.setFont("courier", "normal");
  doc.setFontSize(7.2);
  doc.setTextColor(107, 87, 75);
  doc.text(sealHash, margin + 3, 276);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.8);
  doc.text("AquaGate · Verified before the net hits the water.", margin, 287);
  doc.text(`Audit Record ID: ${audit.id}`, pageWidth - margin, 287, { align: "right" });

  doc.save(`AquaGate_${audit.lotId}_Compliance_Certificate.pdf`);
}
