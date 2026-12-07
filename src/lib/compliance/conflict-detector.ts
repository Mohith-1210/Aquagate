import { diffCalendarDays } from "@/lib/extraction/deterministic-parser";
import type { DocumentClaimRecord, ExtractedLotData, IntegrityConflict } from "@/types/audit";

function normalizeId(val: string | undefined): string {
  return (val ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function normalizeSpecies(val: string | undefined): string {
  const s = (val ?? "").toLowerCase();
  if (s.includes("vannamei") || s.includes("whiteleg") || s.includes("pacific white")) {
    return "penaeus_vannamei";
  }
  if (s.includes("monodon") || s.includes("black tiger")) return "penaeus_monodon";
  return s.replace(/[^a-z]/g, "");
}

function detectFieldMismatch(
  claims: DocumentClaimRecord[],
  extractValue: (c: DocumentClaimRecord) => string | undefined,
  normalizeValue: (raw: string | undefined) => string,
  fieldLabel: string,
  detailPrefix: string
): IntegrityConflict | null {
  const unique = new Map<string, { raw: string; files: string[] }>();
  for (const claim of claims) {
    const raw = extractValue(claim)?.trim();
    if (!raw) continue;
    const norm = normalizeValue(raw);
    if (!norm) continue;
    const hit = unique.get(norm);
    if (hit) hit.files.push(claim.fileName);
    else unique.set(norm, { raw, files: [claim.fileName] });
  }
  if (unique.size <= 1) return null;
  const vals = Array.from(unique.values());
  return {
    field: fieldLabel,
    details: `${detailPrefix} (${vals.map((v) => `${v.raw} in ${v.files.join(", ")}`).join(" vs. ")})`,
    conflictingFiles: vals.flatMap((v) => v.files),
  };
}

function appendSamplingDateChronology(
  extracted: ExtractedLotData,
  ephtIssueVerified: boolean,
  ephtFile: string,
  conflicts: IntegrityConflict[]
): void {
  const issueIso = extracted.ephtIssueDate?.trim();
  const sampleDate = extracted.ephtSampleDate;
  if (!issueIso || !sampleDate) return;
  const issueCheckable = ephtIssueVerified || extracted.ephtIssueDateVerified !== false;
  if (issueCheckable && diffCalendarDays(issueIso, sampleDate) < 0) {
    conflicts.push({
      field: "CROSS_DOC_MISMATCH (Sampling Chronology)",
      details: `MPEDA e-PHT Sample Collection Date (${sampleDate}) falls AFTER Certificate Issue Date (${issueIso}).`,
      conflictingFiles: [ephtFile],
    });
  }
}

function appendSamplingAndHarvestChronology(
  extracted: ExtractedLotData,
  harvestDateVerified: boolean,
  ephtIssueVerified: boolean,
  ephtAgeDays: number,
  conflicts: IntegrityConflict[]
): void {
  const claims = extracted.documentClaims;
  const ephtFile = claims.find((c) => c.docType === "mpeda_epht")?.fileName || extracted.lotId;
  const harvestFile = claims.find((c) => c.docType === "harvest_slip")?.fileName || extracted.lotId;

  if (harvestDateVerified && ephtIssueVerified && ephtAgeDays < 0) {
    conflicts.push({
      field: "CROSS_DOC_MISMATCH (Date Chronology)",
      details: `MPEDA e-PHT issue date (${extracted.ephtIssueDate}) falls AFTER Planned Harvest Date (${extracted.harvestDate}).`,
      conflictingFiles: [ephtFile, harvestFile],
    });
  }
  appendSamplingDateChronology(extracted, ephtIssueVerified, ephtFile, conflicts);
}

function appendTreatmentChronologyConflicts(
  extracted: ExtractedLotData,
  harvestDateVerified: boolean,
  conflicts: IntegrityConflict[]
): void {
  if (!harvestDateVerified) return;
  for (const inp of extracted.inputsUsed) {
    if (inp.applicationDateVerified === false || !inp.applicationDate?.trim()) continue;
    if (diffCalendarDays(extracted.harvestDate, inp.applicationDate) < 0) {
      conflicts.push({
        field: "CROSS_DOC_MISMATCH (Treatment Chronology)",
        details: `Doc 03 treatment (${inp.name}) logged on ${inp.applicationDate} follows Planned Harvest Date (${extracted.harvestDate}).`,
        conflictingFiles: [inp.sourceFile || extracted.lotId],
      });
    }
  }
}

function appendChronologyConflicts(
  extracted: ExtractedLotData,
  harvestDateVerified: boolean,
  ephtIssueVerified: boolean,
  ephtAgeDays: number,
  conflicts: IntegrityConflict[]
): void {
  appendSamplingAndHarvestChronology(
    extracted,
    harvestDateVerified,
    ephtIssueVerified,
    ephtAgeDays,
    conflicts
  );
  appendTreatmentChronologyConflicts(extracted, harvestDateVerified, conflicts);
}

/** Detects Farm ID, Pond ID, Lot ID, Species, and chronological inconsistencies across submitted records. */
export function detectCrossDocConflicts(
  extracted: ExtractedLotData,
  harvestDateVerified: boolean,
  ephtIssueVerified: boolean,
  ephtAgeDays: number
): IntegrityConflict[] {
  const claims = extracted.documentClaims;
  const identityChecks = [
    detectFieldMismatch(claims, (c) => c.farmId, normalizeId, "CROSS_DOC_MISMATCH (CAA Farm ID)", "Conflicting CAA Farm IDs across dossier"),
    detectFieldMismatch(claims, (c) => c.pondNumber, normalizeId, "CROSS_DOC_MISMATCH (Pond ID)", "Conflicting Pond numbers across documents"),
    detectFieldMismatch(claims, (c) => c.lotId, normalizeId, "CROSS_DOC_MISMATCH (Lot ID)", "Conflicting Lot IDs across dossier"),
    detectFieldMismatch(claims, (c) => c.species, normalizeSpecies, "CROSS_DOC_MISMATCH (Species)", "Conflicting cultured species"),
  ];
  const conflicts: IntegrityConflict[] = identityChecks.filter((c): c is IntegrityConflict => c !== null);
  appendChronologyConflicts(extracted, harvestDateVerified, ephtIssueVerified, ephtAgeDays, conflicts);
  return conflicts;
}
