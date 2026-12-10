/**
 * Slot-specific evidence query builders for Docs 01, 02, 03, and 05 grounded in audit records.
 */

import { CAA_BANNED_NAME_RX } from "@/lib/compliance/caa-ban-registry";
import type { AnalyteReadingsSummary } from "@/lib/guidance/doc-highlight-queries";
import {
  buildDateNeedleVariants,
  buildIdentifierVariants,
  findProvenanceMatch,
  makeFindingId,
  uniqueVariants,
  type CandidateQuery,
  type EvidenceQuery,
} from "@/lib/guidance/evidence-query-variants";
import type {
  AuditRunResult,
  DocumentClaimRecord,
  ExtractedInputUsage,
  ExtractedLotData,
} from "@/types/audit";

export { buildEphtQueries } from "@/lib/guidance/doc04-query-builders";

/** Builds audit-grounded queries for Doc 01 (CAA Farm Registration ID, pond, species). */
export function buildFarmIdQueries(params: {
  ext: ExtractedLotData;
  claim: DocumentClaimRecord | undefined;
  mismatch: boolean;
  auditResult: AuditRunResult | null;
}): EvidenceQuery[] {
  const { ext, claim, mismatch, auditResult } = params;
  const farmId = claim?.farmId || ext.farmId;
  const pond = claim?.pondNumber || ext.pondNumber;
  const tone: CandidateQuery["tone"] = mismatch ? "crimson" : "sage";
  const kind = mismatch ? "violation" : "pass";
  const list: EvidenceQuery[] = [];
  const farmProv = findProvenanceMatch(auditResult?.provenance, 1, "farm");

  if (farmId && farmId !== "UNSPECIFIED-FARM-ID") {
    list.push({
      findingId: makeFindingId(1, kind, "farm-id"),
      docSlot: 1,
      kind,
      label: "CAA Farm Registration ID",
      value: farmId,
      needleVariants: buildIdentifierVariants(farmId),
      contextLabel: "Farm ID",
      contextAliases: ["CAA Farm", "MPEDA / CAA Farm ID", "Registration"],
      scoreKind: "id",
      provenanceFieldKey: farmProv?.fieldKey,
      provenanceSnippet: farmProv?.rawSnippet,
      provenancePage: farmProv?.page,
      term: farmId,
      tagLabel: `CAA Farm ID ${farmId}`,
      tone,
    });
  }
  if (pond) {
    list.push({
      findingId: makeFindingId(1, kind, "pond-id"),
      docSlot: 1,
      kind,
      label: "Culture Pond ID",
      value: pond,
      needleVariants: buildIdentifierVariants(pond),
      contextLabel: "Pond",
      contextAliases: ["Culture Pond", "Pond ID"],
      scoreKind: "id",
      term: pond,
      tagLabel: `Pond ${pond} · ${ext.species}`,
      tone,
    });
  }
  if (ext.species) {
    list.push({
      findingId: makeFindingId(1, "info", "species"),
      docSlot: 1,
      kind: "info",
      label: "Cultured Species",
      value: ext.species,
      needleVariants: [ext.species],
      contextLabel: "Species",
      scoreKind: "id",
      term: ext.species,
      tagLabel: `Species: ${ext.species}`,
      tone: "terracotta",
    });
  }
  return list;
}

/** Builds audit-grounded queries for Doc 02 (SHAPHARI hatchery seed certificate). */
export function buildHatcheryQueries(
  ext: ExtractedLotData,
  mismatch: boolean,
  auditResult: AuditRunResult | null
): EvidenceQuery[] {
  const tone: CandidateQuery["tone"] = mismatch ? "crimson" : "sage";
  const kind = mismatch ? "violation" : "pass";
  const list: EvidenceQuery[] = [];
  const stockProv = findProvenanceMatch(auditResult?.provenance, 2, "stock");

  if (ext.hatchery && !ext.hatchery.startsWith("CAA / SHAPHARI")) {
    list.push({
      findingId: makeFindingId(2, kind, "hatchery"),
      docSlot: 2,
      kind,
      label: "Hatchery Seed Source",
      value: ext.hatchery,
      needleVariants: [ext.hatchery],
      contextLabel: "Hatchery",
      contextAliases: ["Seed Source", "SHAPHARI"],
      scoreKind: "id",
      term: ext.hatchery,
      tagLabel: `Seed Source: ${ext.hatchery}`,
      tone,
    });
  }
  if (ext.stockingDate) {
    list.push({
      findingId: makeFindingId(2, "info", "stocking-date"),
      docSlot: 2,
      kind: "info",
      label: "Pond Stocking Date",
      value: ext.stockingDate,
      needleVariants: buildDateNeedleVariants(ext.stockingDate),
      contextLabel: "Stocking Date",
      contextAliases: ["Stocked", "PL Stocking"],
      scoreKind: "date",
      provenanceFieldKey: stockProv?.fieldKey,
      provenanceSnippet: stockProv?.rawSnippet,
      provenancePage: stockProv?.page,
      term: ext.stockingDate,
      tagLabel: `Stocked Date: ${ext.stockingDate}`,
      tone: mismatch ? "crimson" : "sage",
    });
  }
  return list;
}

function appendSingleInputQueries(
  list: EvidenceQuery[],
  entry: ExtractedInputUsage,
  auditResult: AuditRunResult | null
): void {
  const isBanned = CAA_BANNED_NAME_RX.test(entry.name);
  const tone: CandidateQuery["tone"] = isBanned ? "crimson" : "ochre";
  const kind = isBanned ? "violation" : "info";
  const hasWd = Boolean(entry.withdrawalDays && entry.withdrawalDays < 999);
  const wdText = hasWd ? `${entry.withdrawalDays}d withdrawal check` : "CAA prohibited input check";
  const dateDisplay = entry.applicationDateVerified === false ? "Date unverified" : entry.applicationDate;
  const prov = findProvenanceMatch(auditResult?.provenance, 3, entry.name);

  list.push({
    findingId: makeFindingId(3, kind, entry.name),
    docSlot: 3,
    kind,
    label: entry.name,
    value: `${entry.name} (${dateDisplay})`,
    needleVariants: [entry.name],
    contextLabel: entry.name,
    scoreKind: "treatment",
    provenanceFieldKey: prov?.fieldKey,
    provenanceSnippet: prov?.rawSnippet,
    provenancePage: prov?.page,
    term: entry.name,
    tagLabel: `${entry.name} (${dateDisplay}) · ${wdText}`,
    tone,
  });

  if (entry.applicationDateVerified !== false && entry.applicationDate) {
    list.push({
      findingId: makeFindingId(3, kind, `${entry.name}-date`),
      docSlot: 3,
      kind,
      label: `${entry.name} Application Date`,
      value: entry.applicationDate,
      needleVariants: buildDateNeedleVariants(entry.applicationDate),
      contextLabel: entry.name,
      contextAliases: ["Applied", "Date"],
      scoreKind: "treatment",
      term: entry.applicationDate,
      tagLabel: `${entry.name} Applied ${entry.applicationDate}`,
      tone,
    });
  }
}

/** Builds audit-grounded queries for Doc 03 (Farm Input & Medicine Register). */
export function buildInputLogQueries(
  ext: ExtractedLotData,
  auditResult: AuditRunResult | null
): EvidenceQuery[] {
  const banned = (ext.inputsUsed ?? []).filter((inp) => CAA_BANNED_NAME_RX.test(inp.name));
  const withdrawalHeld = (ext.inputsUsed ?? []).filter(
    (inp) =>
      !CAA_BANNED_NAME_RX.test(inp.name) && typeof inp.withdrawalDays === "number" && inp.withdrawalDays > 0
  );
  const list: EvidenceQuery[] = [];
  for (const entry of [...banned, ...withdrawalHeld]) {
    appendSingleInputQueries(list, entry, auditResult);
  }
  if (list.length > 0) return list;

  for (const rawEntry of ext.inputsAndDates ?? []) {
    const cleanName = rawEntry.split("|")[0]?.trim() || rawEntry;
    const dateMatch = rawEntry.match(/\d{4}-\d{2}-\d{2}/);
    const shortToken = cleanName.split(/[\s,(]+/).find((w) => w.length >= 5) ?? cleanName;
    list.push({
      findingId: makeFindingId(3, "pass", "clean-inputs"),
      docSlot: 3,
      kind: "pass",
      label: "Logged Farm Input",
      value: cleanName,
      needleVariants: uniqueVariants([cleanName, dateMatch?.[0], shortToken]),
      contextLabel: cleanName,
      scoreKind: "generic",
      term: shortToken,
      tagLabel: "Feed & probiotics only (0 banned drugs)",
      tone: "sage",
    });
  }
  return list;
}

function appendHarvestMismatchQueries(params: {
  list: EvidenceQuery[];
  claim: DocumentClaimRecord | undefined;
  mismatch: boolean;
  conflictField: string;
}): void {
  const { list, claim, mismatch, conflictField } = params;
  if (!mismatch || !claim) return;
  if (claim.pondNumber) {
    list.push({
      findingId: makeFindingId(5, "violation", "cross-doc-mismatch"),
      docSlot: 5,
      kind: "violation",
      label: `${conflictField} Mismatch`,
      value: claim.pondNumber,
      needleVariants: buildIdentifierVariants(claim.pondNumber),
      contextLabel: "Pond",
      scoreKind: "id",
      term: claim.pondNumber,
      tagLabel: `CROSS_DOC_MISMATCH (${claim.pondNumber})`,
      tone: "crimson",
    });
  }
  if (claim.farmId) {
    list.push({
      findingId: makeFindingId(5, "violation", "farm-id-mismatch"),
      docSlot: 5,
      kind: "violation",
      label: "Farm ID Mismatch",
      value: claim.farmId,
      needleVariants: buildIdentifierVariants(claim.farmId),
      contextLabel: "Farm ID",
      scoreKind: "id",
      term: claim.farmId,
      tagLabel: `CROSS_DOC_MISMATCH (${claim.farmId})`,
      tone: "crimson",
    });
  }
}

function buildHarvestDateQuery(params: {
  ext: ExtractedLotData;
  mismatch: boolean;
  readings: AnalyteReadingsSummary;
  auditResult: AuditRunResult | null;
}): EvidenceQuery {
  const { ext, mismatch, readings: r, auditResult } = params;
  const harvestProv = findProvenanceMatch(auditResult?.provenance, 5, "harvest");
  const badDate = mismatch || r.unverifiedEpht || r.expiredEpht;
  const wdDelay = Boolean(auditResult?.safeHarvestTimeline?.required);
  const kind = badDate ? "violation" : wdDelay ? "info" : "pass";
  return {
    findingId: makeFindingId(5, kind, "harvest-date"),
    docSlot: 5,
    kind,
    label: "Planned Harvest Date",
    value: ext.harvestDate,
    needleVariants: buildDateNeedleVariants(ext.harvestDate),
    contextLabel: "Planned Harvest",
    contextAliases: ["Harvest Date"],
    scoreKind: "date",
    provenanceFieldKey: harvestProv?.fieldKey,
    provenanceSnippet: harvestProv?.rawSnippet,
    provenancePage: harvestProv?.page,
    term: ext.harvestDate,
    tagLabel: `Planned Harvest ${ext.harvestDate} (${ext.tonnageMt} MT)`,
    tone: badDate ? "crimson" : wdDelay ? "ochre" : "sage",
  };
}

/** Builds audit-grounded queries for Doc 05 (Harvest Batch Slip & cross-doc integrity). */
export function buildHarvestSlipQueries(params: {
  ext: ExtractedLotData;
  claim: DocumentClaimRecord | undefined;
  mismatch: boolean;
  readings: AnalyteReadingsSummary;
  auditResult: AuditRunResult | null;
}): EvidenceQuery[] {
  const { ext, claim, mismatch, readings, auditResult } = params;
  const conflictField = auditResult?.integrityAlert?.conflicts[0]?.field ?? "Cross-Doc";
  const list: EvidenceQuery[] = [];
  appendHarvestMismatchQueries({ list, claim, mismatch, conflictField });

  if (ext.harvestDate) {
    list.push(buildHarvestDateQuery({ ext, mismatch, readings, auditResult }));
  }
  if (ext.lotId && ext.lotId !== "LOT-UNSPECIFIED") {
    const kind = mismatch ? "violation" : "pass";
    list.push({
      findingId: makeFindingId(5, kind, "lot-id"),
      docSlot: 5,
      kind,
      label: "Harvest Lot ID",
      value: ext.lotId,
      needleVariants: buildIdentifierVariants(ext.lotId),
      contextLabel: "Lot ID",
      contextAliases: ["Lot"],
      scoreKind: "id",
      term: ext.lotId,
      tagLabel: `Lot ${ext.lotId}`,
      tone: mismatch ? "crimson" : "sage",
    });
  }
  return list;
}
