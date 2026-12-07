import rules from "@/data/regulatory-rules.json";
import {
  classifyInputsUsed,
  formatMarketOutcomesLine,
  getAnalyteReadings,
  type InspectionDocInput,
} from "@/lib/guidance/doc-highlight-queries";
import type { AuditRunResult } from "@/types/audit";

/** Structured per-document reasoning entry shown in the live inspection side-feed. */
export interface DocReasoningRow {
  docIdx: number;
  header: string;
  extracted: string;
  comparison: string;
  statusTone: "sage" | "ochre" | "crimson";
}

/** Synthesizes the five document-by-document reasoning rows shown in the right theater column. */
export function buildDocReasoningRows(
  docs: InspectionDocInput[],
  auditResult: AuditRunResult | null
): DocReasoningRow[] {
  const r = getAnalyteReadings(auditResult);
  const { ext } = r;
  const d0 = docs[0]?.file.name ?? "01_CAA_Farm_ID.pdf";
  const d1 = docs[1]?.file.name ?? "02_Hatchery_Seed.pdf";
  const d2 = docs[2]?.file.name ?? "03_Input_Medicine_Log.pdf";
  const d3 = docs[3]?.file.name ?? "04_MPEDA_ePHT_Report.pdf";
  const d4 = docs[4]?.file.name ?? "05_Harvest_Batch_Slip.pdf";

  const marketSummary = formatMarketOutcomesLine(auditResult);
  let doc4Extracted = "Parsing LC-MS/MS µg/kg analyte table & e-PHT issue date...";
  let doc4Rule = marketSummary;
  let doc4Tone: "sage" | "ochre" | "crimson" = "sage";

  if (ext && auditResult) {
    if (r.cap > 0) {
      doc4Extracted = `Extracted: Chloramphenicol = ${r.cap.toFixed(2)} µg/kg (e-PHT ${ext.ephtIssueDate})`;
      doc4Rule = marketSummary;
      doc4Tone = "crimson";
    } else if (r.nitro > 0) {
      doc4Extracted = `Extracted: ${r.nitroLabel} = ${r.nitro.toFixed(2)} µg/kg (e-PHT ${ext.ephtIssueDate})`;
      doc4Rule = marketSummary;
      doc4Tone = "crimson";
    } else if (r.mg > 0) {
      doc4Extracted = `Extracted: Malachite Green = ${r.mg.toFixed(2)} µg/kg`;
      doc4Rule = marketSummary;
      doc4Tone = "crimson";
    } else if (r.enro > 0) {
      doc4Extracted = `Extracted: Fluoroquinolone = ${r.enro.toFixed(2)} µg/kg`;
      doc4Rule = "vs India CAA 75-Antimicrobial Ban (0.00 Zero Tolerance → FAIL)";
      doc4Tone = "crimson";
    } else if (r.otc > 100) {
      doc4Extracted = `Extracted: Oxytetracycline = ${r.otc.toFixed(1)} µg/kg`;
      doc4Rule = marketSummary;
      doc4Tone = r.otc > 2000 ? "crimson" : "ochre";
    } else if (!r.corePanelVerified) {
      doc4Extracted = "Incomplete / unreadable Doc 04 analyte panel (missing explicit readings)";
      doc4Rule = "Zero-Fabrication Gate: cannot certify ND without full readable e-PHT rows";
      doc4Tone = "crimson";
    } else if (r.unverifiedEpht) {
      doc4Extracted = "Extracted: Core Panel ND · Issue Date unverified";
      doc4Rule = `vs MPEDA ${rules.mpedaShaphari.ePhtMaxValidityDays}-Day Window → UNVERIFIED DATE`;
      doc4Tone = "crimson";
    } else if (r.expiredEpht) {
      doc4Extracted = `Extracted: Core Panel ND · Issue Date ${ext.ephtIssueDate}`;
      doc4Rule = `vs MPEDA ${rules.mpedaShaphari.ePhtMaxValidityDays}-Day Validity Cap (${ext.ePhtAgeDays}d > ${rules.mpedaShaphari.ePhtMaxValidityDays}d → EXPIRED)`;
      doc4Tone = "crimson";
    } else {
      doc4Extracted = `Extracted: Core Bans = ND · OTC = ${r.otc.toFixed(1)} µg/kg · ${ext.ephtIssueDate}`;
      doc4Rule = marketSummary;
      doc4Tone = "sage";
    }
  }

  const { banned, withdrawalHeld, primaryFlagged } = classifyInputsUsed(ext?.inputsUsed);
  const hasBannedInput = banned.length > 0;
  const conflict = auditResult?.integrityAlert?.conflicts?.[0];
  const hasFarmPondConflict = Boolean(conflict && /farm|pond|lot|species/i.test(conflict.field));

  return [
    {
      docIdx: 0,
      header: `DOC 01 · ${d0}`,
      extracted: ext
        ? `Extracted: CAA Farm ID = ${ext.farmId} · Pond ${ext.pondNumber} (${ext.species})`
        : "Locating CAA Farm Registration ID & Pond coordinates...",
      comparison: !auditResult
        ? "Validating cross-document Farm, Pond, and Species claims..."
        : hasFarmPondConflict
          ? `vs Cross-Document Consistency (${conflict?.field ?? "Conflict"} → MISMATCH)`
          : "vs Cross-Document Farm/Pond/Species Consistency → VERIFIED",
      statusTone: hasFarmPondConflict ? "crimson" : "sage",
    },
    {
      docIdx: 1,
      header: `DOC 02 · ${d1}`,
      extracted: ext
        ? `Extracted: ${ext.hatchery} · Stocked ${ext.stockingDate}`
        : "Locating seed source & stocking date...",
      comparison: !auditResult
        ? "Checking cross-document Seed Source & Farm/Pond consistency..."
        : hasFarmPondConflict
          ? `vs Cross-Document Consistency (${conflict?.field ?? "Conflict"} → MISMATCH)`
          : "vs Cross-Document Seed & Farm/Pond Traceability → VERIFIED",
      statusTone: hasFarmPondConflict ? "crimson" : "sage",
    },
    {
      docIdx: 2,
      header: `DOC 03 · ${d2}`,
      extracted: !ext
        ? "Scanning pond feed, probiotic & antimicrobial administration ledger..."
        : primaryFlagged
          ? `Extracted: ${primaryFlagged.name} (${primaryFlagged.applicationDateVerified === false ? "Date unverified" : primaryFlagged.applicationDate}${
              primaryFlagged.withdrawalDays && primaryFlagged.withdrawalDays < 999
                ? `, ${primaryFlagged.withdrawalDays}d WD`
                : ""
            })${banned.length > 1 ? ` + ${banned.length - 1} more banned` : ""}`
          : "Extracted: Feed & probiotics only (0 antimicrobial treatments logged)",
      comparison: !auditResult
        ? "Checking CAA 75 prohibited drugs & withdrawal periods..."
        : hasBannedInput
          ? "vs CAA 75-Antimicrobial Ban (June 3, 2026) → BANNED INPUT LOGGED"
          : auditResult.safeHarvestTimeline?.required
            ? `vs ${auditResult.safeHarvestTimeline.withdrawalDays}d Withdrawal Period (${auditResult.safeHarvestTimeline.daysShort}d short → DELAY HARVEST)`
            : withdrawalHeld.length > 0
              ? "vs Withdrawal Period Schedule → VERIFIED CLEARANCE"
              : "vs CAA Prohibited Inputs & Withdrawal Schedule → VERIFIED",
      statusTone: hasBannedInput ? "crimson" : auditResult?.safeHarvestTimeline?.required ? "ochre" : "sage",
    },
    {
      docIdx: 3,
      header: `DOC 04 · ${d3}`,
      extracted: doc4Extracted,
      comparison: doc4Rule,
      statusTone: doc4Tone,
    },
    {
      docIdx: 4,
      header: `DOC 05 · ${d4}`,
      extracted: ext
        ? `Extracted: Lot ${ext.lotId} · Planned Harvest ${ext.harvestDateVerified === false ? "Unverified" : ext.harvestDate} (${ext.tonnageVerified ? `${ext.tonnageMt} MT` : "Tonnage unverified"})`
        : "Reading Lot Reference ID, Planned Harvest Date & Weight...",
      comparison: !auditResult
        ? "Cross-checking e-PHT age window & Lot/Farm consistency..."
        : r.unverifiedEpht
          ? "vs MPEDA 20-Day Window → UNVERIFIED DATE"
          : r.expiredEpht
            ? `vs MPEDA 20-Day Window (${ext!.ePhtAgeDays}d elapsed → EXPIRED)`
            : `vs Lot Traceability & e-PHT ${ext!.ePhtAgeDays}d ≤ ${rules.mpedaShaphari.ePhtMaxValidityDays}d Window → VERIFIED`,
      statusTone: r.expiredEpht || r.unverifiedEpht ? "crimson" : "sage",
    },
  ];
}
