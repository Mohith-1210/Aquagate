/**
 * Public facade for document highlight query generation and analyte summary extraction
 * across the 5 mandatory AquaGate dossier slots.
 */

import rules from "@/data/regulatory-rules.json";
import { CAA_BANNED_NAME_RX } from "@/lib/compliance/caa-ban-registry";
import {
  buildEphtQueries,
  buildFarmIdQueries,
  buildHarvestSlipQueries,
  buildHatcheryQueries,
  buildInputLogQueries,
} from "@/lib/guidance/doc-slot-query-builders";
import type { EvidenceQuery } from "@/lib/guidance/evidence-query-variants";
import type {
  AuditRunResult,
  ExtractedAnalyte,
  ExtractedInputUsage,
  ExtractedLotData,
  MandatoryDocKey,
} from "@/types/audit";

export type {
  CandidateQuery,
  EvidenceFindingKind,
  EvidenceQuery,
  EvidenceScoreKind,
} from "./evidence-query-variants";
export { makeFindingId, SLOT_NUMBER_BY_KEY, toFindingSlug } from "./evidence-query-variants";

/** Nominal 11.0s baseline duration reference used by trace summaries. */
export const LIVE_INSPECTION_TOTAL_MS = 11000;

/** Input descriptor pairing a mandatory pre-harvest slot with an uploaded `File`. */
export interface InspectionDocInput {
  slotKey: MandatoryDocKey;
  slotIndex: string;
  slotTitle: string;
  file: File;
}

const NITRO_KEYS = new Set(["aoz", "amoz", "ahd", "sem", "dnsh", "nitrofurans", "nitrofuran"]);

function pickHighestAnalyte(
  analytes: ExtractedAnalyte[],
  keys: string[]
): { entry: ExtractedAnalyte | undefined; value: number; explicitlyVerified: boolean } {
  const matches = analytes.filter((a) => keys.includes(a.key));
  if (matches.length === 0) return { entry: undefined, value: 0, explicitlyVerified: false };
  const top = [...matches].sort((a, b) => b.measuredUgKg - a.measuredUgKg)[0];
  if (!top) return { entry: undefined, value: 0, explicitlyVerified: false };
  return {
    entry: top,
    value: top.measuredUgKg,
    explicitlyVerified: matches.some((m) => m.explicitlyPrinted === true || m.measuredUgKg > 0),
  };
}

function analyteLabel(entry: ExtractedAnalyte | undefined, fallback: string): string {
  return entry?.name || entry?.key || fallback;
}

function computeDateFlags(ext: ExtractedLotData | undefined) {
  if (!ext) return { datesVerified: false, expiredEpht: false, unverifiedEpht: false };
  const hasIssue = Boolean(ext.ephtIssueDate?.trim());
  const issueOk = ext.ephtIssueDateVerified !== false;
  const harvestOk = ext.harvestDateVerified !== false;
  const datesVerified = issueOk && harvestOk && hasIssue && ext.ePhtAgeDays >= 0;
  const expiredEpht = datesVerified && ext.ePhtAgeDays > rules.mpedaShaphari.ePhtMaxValidityDays;
  return { datesVerified, expiredEpht, unverifiedEpht: !datesVerified };
}

/** Extracts normalized analyte readings and core-panel verification flags for UI inspection theater panels. */
export function getAnalyteReadings(auditResult: AuditRunResult | null) {
  const ext = auditResult?.extracted;
  const analytes = ext?.labAnalytesUgKg ?? [];
  const cap = pickHighestAnalyte(analytes, ["chloramphenicol"]);
  const nitro = pickHighestAnalyte(analytes, Array.from(NITRO_KEYS));
  const coreMg = pickHighestAnalyte(analytes, ["malachite_green"]);
  const mg = pickHighestAnalyte(analytes, ["malachite_green", "crystal_violet"]);
  const enro = pickHighestAnalyte(analytes, [
    "enrofloxacin",
    "ciprofloxacin",
    "sarafloxacin",
    "norfloxacin",
    "ofloxacin",
    "oxolinic_acid",
    "flumequine",
  ]);
  const otc = pickHighestAnalyte(analytes, ["oxytetracycline"]);
  const dateFlags = computeDateFlags(ext);
  const corePanelVerified = Boolean(
    ext &&
    ext.labDataExtracted !== false &&
    cap.explicitlyVerified &&
    nitro.explicitlyVerified &&
    coreMg.explicitlyVerified &&
    otc.explicitlyVerified
  );

  return {
    ext,
    cap: cap.value,
    nitro: nitro.value,
    nitroLabel: analyteLabel(nitro.entry, "Nitrofurans"),
    nitroToken: (nitro.entry?.key ?? "AOZ").toUpperCase(),
    mg: mg.value,
    enro: enro.value,
    enroName: analyteLabel(enro.entry, "Enrofloxacin"),
    enroKey: enro.entry?.key ?? "enrofloxacin",
    otc: otc.value,
    ...dateFlags,
    corePanelVerified,
  };
}

/** Structured analyte summary inferred from `getAnalyteReadings`. */
export type AnalyteReadingsSummary = ReturnType<typeof getAnalyteReadings>;

/** Formats per-market outcome statuses into a compact live inspection status banner line. */
export function formatMarketOutcomesLine(auditResult: AuditRunResult | null): string {
  if (!auditResult?.markets?.length) {
    return "Comparing against USA 0.00 | EU RPA | Japan ND | China ND...";
  }
  const tag = (code: "USA" | "EU" | "Japan" | "China") => {
    const m = auditResult.markets.find((mk) => mk.code === code);
    if (!m) return "N/A";
    return m.thresholdBar?.unavailable ? "HOLD" : m.status.toUpperCase();
  };
  return `vs USA (${tag("USA")}) | EU (${tag("EU")}) | Japan (${tag("Japan")}) | China (${tag("China")})`;
}

/** Partitions Doc 03 farm inputs into CAA-banned usages vs. permitted treatments with withdrawal periods. */
export function classifyInputsUsed(inputsUsed: ExtractedInputUsage[] | undefined) {
  const list = inputsUsed ?? [];
  const banned = list.filter((inp) => CAA_BANNED_NAME_RX.test(inp.name));
  const withdrawalHeld = list.filter(
    (inp) =>
      !CAA_BANNED_NAME_RX.test(inp.name) && typeof inp.withdrawalDays === "number" && inp.withdrawalDays > 0
  );
  return { list, banned, withdrawalHeld, primaryFlagged: banned[0] ?? withdrawalHeld[0] ?? list[0] };
}

/** Builds ordered audit-grounded evidence queries for a document slot. */
export function buildEvidenceQueriesForDoc(
  slotKey: MandatoryDocKey,
  auditResult: AuditRunResult | null
): EvidenceQuery[] {
  const r = getAnalyteReadings(auditResult);
  const { ext } = r;
  if (!ext) return [];

  const claim = ext.documentClaims?.find((c) => c.docType === slotKey);
  const mismatch = Boolean(auditResult?.integrityAlert?.detected);

  switch (slotKey) {
    case "caa_farm_id":
      return buildFarmIdQueries({ ext, claim, mismatch, auditResult });
    case "hatchery_cert":
      return buildHatcheryQueries(ext, mismatch, auditResult);
    case "input_log":
      return buildInputLogQueries(ext, auditResult);
    case "mpeda_epht":
      return buildEphtQueries(ext, r, formatMarketOutcomesLine(auditResult), auditResult);
    case "harvest_slip":
      return buildHarvestSlipQueries({ ext, claim, mismatch, readings: r, auditResult });
  }
}

/** Alias preserving existing callers importing `buildCandidateQueriesForDoc`. */
export function buildCandidateQueriesForDoc(
  slotKey: MandatoryDocKey,
  auditResult: AuditRunResult | null
): EvidenceQuery[] {
  return buildEvidenceQueriesForDoc(slotKey, auditResult);
}
