/**
 * Needle variant generators and audit-grounded evidence query types for the Live Inspection Theater.
 * Derives every search candidate strictly from audit-extracted values, ISO dates, and provenance snippets.
 */

import type { FieldProvenance, MandatoryDocKey } from "@/types/audit";

/** Visual semantic kind governing outline/badge styling and status icon in overlays. */
export type EvidenceFindingKind = "violation" | "pass" | "info";

/** Semantic scoring category passed to `scoreOccurrence`. */
export type EvidenceScoreKind = "residue" | "treatment" | "id" | "date" | "generic";

/** Ordered context-aware search query and annotation metadata for locating evidence inside a document. */
export interface CandidateQuery {
  term: string;
  tagLabel: string;
  tone: "terracotta" | "sage" | "ochre" | "crimson";
  /** Optional contextual pattern required on the matched line or preceding lines. */
  contextRx?: RegExp;
  /** Optional exclusion pattern rejecting reference limits / RPA thresholds when locating measured values. */
  excludeLineRx?: RegExp;
}

/** Rich audit-derived evidence locator query linking PDF coordinates, feed rows, and verdict findings. */
export interface EvidenceQuery extends CandidateQuery {
  findingId: string;
  docSlot: 1 | 2 | 3 | 4 | 5;
  kind: EvidenceFindingKind;
  label: string;
  value: string;
  needleVariants: string[];
  contextLabel?: string;
  contextAliases?: string[];
  excludeTerms?: string[];
  scoreKind: EvidenceScoreKind;
  provenanceFieldKey?: string;
  provenanceSnippet?: string;
  provenancePage?: number | null;
}

const MONTH_ABBR = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const UNIT_SUFFIXES = ["ug/kg", "µg/kg", "ppb"] as const;

/** Maps mandatory document slot keys to 1-based document numbers. */
export const SLOT_NUMBER_BY_KEY: Readonly<Record<MandatoryDocKey, 1 | 2 | 3 | 4 | 5>> = {
  caa_farm_id: 1,
  hatchery_cert: 2,
  input_log: 3,
  mpeda_epht: 4,
  harvest_slip: 5,
};

/** Converts arbitrary labels into stable kebab-case slugs for `<docSlot>:<kind>:<slug>` finding IDs. */
export function toFindingSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "item";
}

/** Builds formatted `<docSlot>:<kind>:<slug>` identifiers. */
export function makeFindingId(docSlot: 1 | 2 | 3 | 4 | 5, kind: EvidenceFindingKind, slug: string): string {
  return `${docSlot}:${kind}:${toFindingSlug(slug)}`;
}

/** Deduplicates non-empty query variant strings while preserving order. */
export function uniqueVariants(items: ReadonlyArray<string | undefined | null>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const trimmed = item?.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

/** Generates printed decimal/comma/trailing-zero and unit-suffixed variants for a numeric residue reading. */
export function buildNumericNeedleVariants(value: number, decimals = 2): string[] {
  if (!Number.isFinite(value) || value < 0) return [];
  const baseFixed = value.toFixed(decimals);
  const commaFixed = baseFixed.replace(".", ",");
  const threeDec = value.toFixed(3);
  const commaThreeDec = threeDec.replace(".", ",");
  const plain = String(value);
  const bareForms = uniqueVariants([baseFixed, commaFixed, threeDec, commaThreeDec, plain]);

  const withUnits: string[] = [];
  for (const num of [baseFixed, commaFixed, plain]) {
    for (const unit of UNIT_SUFFIXES) {
      withUnits.push(`${num} ${unit}`);
    }
  }
  return uniqueVariants([...bareForms, ...withUnits]);
}

/** Converts an ISO date (`YYYY-MM-DD`) into common printed lab/certificate date variants. */
export function buildDateNeedleVariants(isoDate: string | undefined | null): string[] {
  if (!isoDate) return [];
  const trimmed = isoDate.trim();
  const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m || !m[1] || !m[2] || !m[3]) return uniqueVariants([trimmed]);
  const [, yyyy, mm, dd] = m;
  const monIdx = Number(mm) - 1;
  const mon = MONTH_ABBR.at(monIdx);
  const dayNoZero = String(Number(dd));
  const monForms = mon
    ? [
        `${dd}-${mon}-${yyyy}`,
        `${dd} ${mon} ${yyyy}`,
        `${dayNoZero} ${mon} ${yyyy}`,
        `${dayNoZero}-${mon}-${yyyy}`,
      ]
    : [];
  return uniqueVariants([trimmed, ...monForms, `${dd}/${mm}/${yyyy}`, `${dd}.${mm}.${yyyy}`]);
}

/** Expands Pond / Farm / Lot identifiers to include hyphen-normalized Pond ID forms (`P04` / `P-04`). */
export function buildIdentifierVariants(idValue: string | undefined | null): string[] {
  if (!idValue) return [];
  const trimmed = idValue.trim();
  if (!trimmed) return [];
  const pondMatch = trimmed.match(/^p[-_\s]?0*(\d+)$/i);
  if (!pondMatch?.[1]) return [trimmed];
  const digits = pondMatch[1];
  const padded = digits.padStart(2, "0");
  return uniqueVariants([trimmed, `P-${padded}`, `P${padded}`, `P-${digits}`, `P${digits}`]);
}

/** Looks up matching server-side `FieldProvenance` metadata (page + rawSnippet) for a doc slot and keyword. */
export function findProvenanceMatch(
  provenance: ReadonlyArray<FieldProvenance> | undefined,
  docSlot: 1 | 2 | 3 | 4 | 5,
  fieldHint: string
): FieldProvenance | undefined {
  if (!provenance?.length) return undefined;
  const lowerHint = fieldHint.toLowerCase();
  return provenance.find(
    (p) =>
      p.docSlot === docSlot &&
      (p.fieldKey.toLowerCase().includes(lowerHint) || p.label.toLowerCase().includes(lowerHint))
  );
}
