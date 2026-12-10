import rules from "@/data/regulatory-rules.json";
import {
  buildEvidenceQueriesForDoc,
  classifyInputsUsed,
  formatMarketOutcomesLine,
  getAnalyteReadings,
  type AnalyteReadingsSummary,
  type InspectionDocInput,
} from "@/lib/guidance/doc-highlight-queries";
import type { AuditRunResult, ExtractedLotData } from "@/types/audit";

/** Structured per-document reasoning entry shown in the live inspection side-feed. */
export interface DocReasoningRow {
  docIdx: number;
  header: string;
  extracted: string;
  comparison: string;
  statusTone: "sage" | "ochre" | "crimson";
  /** Linked evidence query IDs (`<docSlot>:<kind>:<slug>`) gating lockstep feed reveal. */
  findingIds: string[];
}

type RawReasoningRow = Omit<DocReasoningRow, "findingIds">;

interface Doc04ReasonRule {
  matches: (r: AnalyteReadingsSummary) => boolean;
  format: (
    r: AnalyteReadingsSummary,
    ext: ExtractedLotData,
    marketSummary: string
  ) => Omit<RawReasoningRow, "docIdx" | "header">;
}

const DOC04_REASON_RULES: ReadonlyArray<Doc04ReasonRule> = [
  {
    matches: (r) => r.cap > 0,
    format: (r, ext, marketSummary) => ({
      extracted: `Extracted: Chloramphenicol = ${r.cap.toFixed(2)} µg/kg (e-PHT ${ext.ephtIssueDate})`,
      comparison: marketSummary,
      statusTone: "crimson",
    }),
  },
  {
    matches: (r) => r.nitro > 0,
    format: (r, ext, marketSummary) => ({
      extracted: `Extracted: ${r.nitroLabel} = ${r.nitro.toFixed(2)} µg/kg (e-PHT ${ext.ephtIssueDate})`,
      comparison: marketSummary,
      statusTone: "crimson",
    }),
  },
  {
    matches: (r) => r.mg > 0,
    format: (r, _ext, marketSummary) => ({
      extracted: `Extracted: Malachite Green = ${r.mg.toFixed(2)} µg/kg`,
      comparison: marketSummary,
      statusTone: "crimson",
    }),
  },
  {
    matches: (r) => r.enro > 0,
    format: (r) => ({
      extracted: `Extracted: Fluoroquinolone = ${r.enro.toFixed(2)} µg/kg`,
      comparison: "vs India CAA 75-Antimicrobial Ban (0.00 Zero Tolerance → FAIL)",
      statusTone: "crimson",
    }),
  },
  {
    matches: (r) => r.otc > 100,
    format: (r, _ext, marketSummary) => ({
      extracted: `Extracted: Oxytetracycline = ${r.otc.toFixed(1)} µg/kg`,
      comparison: marketSummary,
      statusTone: r.otc > 2000 ? "crimson" : "ochre",
    }),
  },
  {
    matches: (r) => !r.corePanelVerified,
    format: () => ({
      extracted: "Incomplete / unreadable Doc 04 analyte panel (missing explicit readings)",
      comparison: "Zero-Fabrication Gate: cannot certify ND without full readable e-PHT rows",
      statusTone: "crimson",
    }),
  },
  {
    matches: (r) => r.unverifiedEpht,
    format: () => ({
      extracted: "Extracted: Core Panel ND · Issue Date unverified",
      comparison: `vs MPEDA ${rules.mpedaShaphari.ePhtMaxValidityDays}-Day Window → UNVERIFIED DATE`,
      statusTone: "crimson",
    }),
  },
  {
    matches: (r) => r.expiredEpht,
    format: (_r, ext) => ({
      extracted: `Extracted: Core Panel ND · Issue Date ${ext.ephtIssueDate}`,
      comparison: `vs MPEDA ${rules.mpedaShaphari.ePhtMaxValidityDays}-Day Validity Cap (${ext.ePhtAgeDays}d > ${rules.mpedaShaphari.ePhtMaxValidityDays}d → EXPIRED)`,
      statusTone: "crimson",
    }),
  },
];

function withSlotFindingIds(
  slotKey: "caa_farm_id" | "hatchery_cert" | "input_log" | "mpeda_epht" | "harvest_slip",
  auditResult: AuditRunResult | null,
  row: RawReasoningRow
): DocReasoningRow {
  const findingIds = buildEvidenceQueriesForDoc(slotKey, auditResult).map((q) => q.findingId);
  return { ...row, findingIds };
}

function buildDoc04Row(
  d3: string,
  auditResult: AuditRunResult | null,
  r: AnalyteReadingsSummary,
  marketSummary: string
): RawReasoningRow {
  const { ext } = r;
  if (!ext || !auditResult) {
    return {
      docIdx: 3,
      header: `DOC 04 · ${d3}`,
      extracted: "Parsing LC-MS/MS µg/kg analyte table & e-PHT issue date...",
      comparison: marketSummary,
      statusTone: "sage",
    };
  }

  const hit = DOC04_REASON_RULES.find((rule) => rule.matches(r));
  if (hit) {
    return { docIdx: 3, header: `DOC 04 · ${d3}`, ...hit.format(r, ext, marketSummary) };
  }

  return {
    docIdx: 3,
    header: `DOC 04 · ${d3}`,
    extracted: `Extracted: Core Bans = ND · OTC = ${r.otc.toFixed(1)} µg/kg · ${ext.ephtIssueDate}`,
    comparison: marketSummary,
    statusTone: "sage",
  };
}

function formatFlaggedInputSummary(ext: ExtractedLotData, extraBannedCount: number): string {
  const { primaryFlagged } = classifyInputsUsed(ext.inputsUsed);
  if (!primaryFlagged) return "Extracted: Feed & probiotics only (0 antimicrobial treatments logged)";
  const dateLabel =
    primaryFlagged.applicationDateVerified === false ? "Date unverified" : primaryFlagged.applicationDate;
  const hasWd = Boolean(primaryFlagged.withdrawalDays && primaryFlagged.withdrawalDays < 999);
  const wdLabel = hasWd ? `, ${primaryFlagged.withdrawalDays}d WD` : "";
  const extra = extraBannedCount > 0 ? ` + ${extraBannedCount} more banned` : "";
  return `Extracted: ${primaryFlagged.name} (${dateLabel}${wdLabel})${extra}`;
}

function buildDoc03ComparisonText(
  auditResult: AuditRunResult | null,
  hasBanned: boolean,
  withdrawalHeldCount: number
): string {
  if (!auditResult) return "Checking CAA 75 prohibited drugs & withdrawal periods...";
  if (hasBanned) return "vs CAA 75-Antimicrobial Ban (June 3, 2026) → BANNED INPUT LOGGED";
  const tl = auditResult.safeHarvestTimeline;
  if (tl?.required) {
    return `vs ${tl.withdrawalDays}d Withdrawal Period (${tl.daysShort}d short → DELAY HARVEST)`;
  }
  return withdrawalHeldCount > 0
    ? "vs Withdrawal Period Schedule → VERIFIED CLEARANCE"
    : "vs CAA Prohibited Inputs & Withdrawal Schedule → VERIFIED";
}

function buildDoc03Row(
  d2: string,
  auditResult: AuditRunResult | null,
  ext: ExtractedLotData | undefined
): RawReasoningRow {
  const { banned, withdrawalHeld } = classifyInputsUsed(ext?.inputsUsed);
  const hasBannedInput = banned.length > 0;
  const extracted = ext
    ? formatFlaggedInputSummary(ext, banned.length - 1)
    : "Scanning pond feed, probiotic & antimicrobial administration ledger...";
  const timelineRequired = Boolean(auditResult?.safeHarvestTimeline?.required);

  return {
    docIdx: 2,
    header: `DOC 03 · ${d2}`,
    extracted,
    comparison: buildDoc03ComparisonText(auditResult, hasBannedInput, withdrawalHeld.length),
    statusTone: hasBannedInput ? "crimson" : timelineRequired ? "ochre" : "sage",
  };
}

function buildDoc05Row(
  d4: string,
  auditResult: AuditRunResult | null,
  r: AnalyteReadingsSummary
): RawReasoningRow {
  const { ext } = r;
  const ageDays = ext?.ePhtAgeDays ?? 0;
  const maxDays = rules.mpedaShaphari.ePhtMaxValidityDays;
  const harvestLabel = ext?.harvestDateVerified === false ? "Unverified" : ext?.harvestDate;
  const tonnageLabel = ext?.tonnageVerified ? `${ext.tonnageMt} MT` : "Tonnage unverified";

  let comparison = "Cross-checking e-PHT age window & Lot/Farm consistency...";
  if (auditResult) {
    if (r.unverifiedEpht) {
      comparison = "vs MPEDA 20-Day Window → UNVERIFIED DATE";
    } else if (r.expiredEpht) {
      comparison = `vs MPEDA 20-Day Window (${ageDays}d elapsed → EXPIRED)`;
    } else {
      comparison = `vs Lot Traceability & e-PHT ${ageDays}d ≤ ${maxDays}d Window → VERIFIED`;
    }
  }

  return {
    docIdx: 4,
    header: `DOC 05 · ${d4}`,
    extracted: ext
      ? `Extracted: Lot ${ext.lotId} · Planned Harvest ${harvestLabel} (${tonnageLabel})`
      : "Reading Lot Reference ID, Planned Harvest Date & Weight...",
    comparison,
    statusTone: r.expiredEpht || r.unverifiedEpht ? "crimson" : "sage",
  };
}

function buildDoc01Row(
  d0: string,
  auditResult: AuditRunResult | null,
  ext: ExtractedLotData | undefined,
  conflictField: string | null
): RawReasoningRow {
  const comparison = !auditResult
    ? "Validating cross-document Farm, Pond, and Species claims..."
    : conflictField
      ? `vs Cross-Document Consistency (${conflictField} → MISMATCH)`
      : "vs Cross-Document Farm/Pond/Species Consistency → VERIFIED";
  return {
    docIdx: 0,
    header: `DOC 01 · ${d0}`,
    extracted: ext
      ? `Extracted: CAA Farm ID = ${ext.farmId} · Pond ${ext.pondNumber} (${ext.species})`
      : "Locating CAA Farm Registration ID & Pond coordinates...",
    comparison,
    statusTone: conflictField ? "crimson" : "sage",
  };
}

function buildDoc02Row(
  d1: string,
  auditResult: AuditRunResult | null,
  ext: ExtractedLotData | undefined,
  conflictField: string | null
): RawReasoningRow {
  const comparison = !auditResult
    ? "Checking cross-document Seed Source & Farm/Pond consistency..."
    : conflictField
      ? `vs Cross-Document Consistency (${conflictField} → MISMATCH)`
      : "vs Cross-Document Seed & Farm/Pond Traceability → VERIFIED";
  return {
    docIdx: 1,
    header: `DOC 02 · ${d1}`,
    extracted: ext
      ? `Extracted: ${ext.hatchery} · Stocked ${ext.stockingDate}`
      : "Locating seed source & stocking date...",
    comparison,
    statusTone: conflictField ? "crimson" : "sage",
  };
}

function slotDocName(docs: InspectionDocInput[], idx: number, fallback: string): string {
  return docs.at(idx)?.file.name ?? fallback;
}

/** Synthesizes the five document-by-document reasoning rows shown in the right theater column. */
export function buildDocReasoningRows(
  docs: InspectionDocInput[],
  auditResult: AuditRunResult | null
): DocReasoningRow[] {
  const r = getAnalyteReadings(auditResult);
  const marketSummary = formatMarketOutcomesLine(auditResult);
  const conflict = auditResult?.integrityAlert?.conflicts.at(0);
  const conflictField = conflict && /farm|pond|lot|species/i.test(conflict.field) ? conflict.field : null;

  return [
    withSlotFindingIds(
      "caa_farm_id",
      auditResult,
      buildDoc01Row(slotDocName(docs, 0, "01_CAA_Farm_ID.pdf"), auditResult, r.ext, conflictField)
    ),
    withSlotFindingIds(
      "hatchery_cert",
      auditResult,
      buildDoc02Row(slotDocName(docs, 1, "02_Hatchery_Seed.pdf"), auditResult, r.ext, conflictField)
    ),
    withSlotFindingIds(
      "input_log",
      auditResult,
      buildDoc03Row(slotDocName(docs, 2, "03_Input_Medicine_Log.pdf"), auditResult, r.ext)
    ),
    withSlotFindingIds(
      "mpeda_epht",
      auditResult,
      buildDoc04Row(slotDocName(docs, 3, "04_MPEDA_ePHT_Report.pdf"), auditResult, r, marketSummary)
    ),
    withSlotFindingIds(
      "harvest_slip",
      auditResult,
      buildDoc05Row(slotDocName(docs, 4, "05_Harvest_Batch_Slip.pdf"), auditResult, r)
    ),
  ];
}
