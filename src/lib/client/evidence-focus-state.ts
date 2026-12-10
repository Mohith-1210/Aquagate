/**
 * Pure click-to-evidence focus state helpers mapping finding IDs, verdict cards,
 * provenance rows, and PDF resolution outcomes deterministically.
 */

import type { LocatedEvidenceBox } from "@/lib/client/pdf-evidence-resolver";
import { buildEvidenceQueriesForDoc } from "@/lib/guidance/doc-highlight-queries";
import type { AuditRunResult, FieldProvenance } from "@/types/audit";

/** Active click-to-evidence focus target dispatched across feed rows, verdict findings, and inspector. */
export interface EvidenceFocusTarget {
  findingId: string;
  docSlot: 1 | 2 | 3 | 4 | 5;
  page: number | null;
  label: string;
  nonce: number;
}

/** Indexed resolution summary recorded once per document slot in the focus registry. */
export interface DocumentEvidenceRegistryEntry {
  docSlot: 1 | 2 | 3 | 4 | 5;
  hasTextLayer: boolean;
  boxesByFindingId: ReadonlyMap<string, LocatedEvidenceBox>;
  unmatchedIds: ReadonlySet<string>;
}

/** Deterministic resolution outcome for an active `focusEvidence` request. */
export type FocusResolutionOutcome =
  | { kind: "pending" }
  | {
      kind: "located";
      page: number;
      revealTop: number;
      boxTop: number;
      announcement: string;
    }
  | {
      kind: "unavailable";
      page: number;
      announcement: string;
    };

/** Parses leading 1..5 document slot number from `<docSlot>:<kind>:<slug>`. */
export function parseDocSlotFromFindingId(findingId: string): 1 | 2 | 3 | 4 | 5 {
  const prefix = Number(findingId.split(":")[0]);
  if (prefix === 1 || prefix === 2 || prefix === 3 || prefix === 4 || prefix === 5) {
    return prefix;
  }
  return 4;
}

/** Converts a `FieldProvenance` row to its corresponding canonical `<docSlot>:<kind>:<slug>` finding ID. */
export function resolveFindingIdForProvenanceRow(row: FieldProvenance, audit: AuditRunResult | null): string {
  const slotKey =
    row.docSlot === 1
      ? "caa_farm_id"
      : row.docSlot === 2
        ? "hatchery_cert"
        : row.docSlot === 3
          ? "input_log"
          : row.docSlot === 4
            ? "mpeda_epht"
            : "harvest_slip";
  const queries = buildEvidenceQueriesForDoc(slotKey, audit);
  const byFieldKey = queries.find((q) => q.provenanceFieldKey === row.fieldKey);
  if (byFieldKey) return byFieldKey.findingId;

  const lowerLabel = row.label.toLowerCase();
  const byLabel = queries.find(
    (q) => lowerLabel.includes(q.label.toLowerCase()) || q.label.toLowerCase().includes(lowerLabel)
  );
  if (byLabel) return byLabel.findingId;
  return `${row.docSlot}:info:${row.fieldKey.replace(/[^a-z0-9]+/gi, "-")}`;
}

function findQueryMatchInSlots(hay: string, audit: AuditRunResult | null): string | undefined {
  const queries = [
    ...buildEvidenceQueriesForDoc("mpeda_epht", audit),
    ...buildEvidenceQueriesForDoc("input_log", audit),
    ...buildEvidenceQueriesForDoc("harvest_slip", audit),
    ...buildEvidenceQueriesForDoc("caa_farm_id", audit),
  ];
  return queries.find(
    (q) =>
      hay.includes(q.label.toLowerCase()) ||
      (q.contextAliases ?? []).some((alias) => hay.includes(alias.toLowerCase()))
  )?.findingId;
}

/** Maps a plain-English QM finding headline/detail to its supporting `<docSlot>:<kind>:<slug>` ID. */
export function resolveFindingIdForVerdictFinding(params: {
  title: string;
  detail: string;
  audit: AuditRunResult | null;
}): string {
  const { title, detail, audit } = params;
  const hay = `${title} ${detail}`.toLowerCase();
  if (/mismatch|integrity|conflict/i.test(hay)) {
    const doc05 = buildEvidenceQueriesForDoc("harvest_slip", audit);
    return doc05.find((q) => q.findingId.includes("mismatch"))?.findingId ?? "5:violation:cross-doc-mismatch";
  }
  if (/withdrawal|harvest delay|medicine|input register/i.test(title)) {
    return buildEvidenceQueriesForDoc("input_log", audit)[0]?.findingId ?? "3:info:oxytetracycline";
  }
  if (/expired|validity|20-day|epht|e-pht/i.test(hay)) {
    const doc04 = buildEvidenceQueriesForDoc("mpeda_epht", audit);
    return (
      doc04.find((q) => q.findingId.includes("epht-issue-date"))?.findingId ?? "4:violation:epht-issue-date"
    );
  }
  return findQueryMatchInSlots(hay, audit) ?? "4:pass:epht-issue-date";
}

/** Resolves whether a focus request can highlight a verified box or must report honest fallback. */
export function resolveFocusAgainstRegistry(params: {
  target: EvidenceFocusTarget;
  entry: DocumentEvidenceRegistryEntry | undefined;
  activeNonce: number;
}): FocusResolutionOutcome | null {
  const { target, entry, activeNonce } = params;
  if (target.nonce !== activeNonce) return null;
  if (!entry) return { kind: "pending" };

  const box = entry.boxesByFindingId.get(target.findingId);
  const slotPad = String(target.docSlot).padStart(2, "0");
  const label = target.label || box?.label || target.findingId;

  if (!entry.hasTextLayer || !box || entry.unmatchedIds.has(target.findingId)) {
    return {
      kind: "unavailable",
      page: box?.pageNumber ?? target.page ?? 1,
      announcement: `Exact coordinates unavailable for ${label}`,
    };
  }

  return {
    kind: "located",
    page: box.pageNumber,
    revealTop: box.revealTop,
    boxTop: box.top,
    announcement: `Highlighted ${label} on Document ${slotPad}, page ${box.pageNumber}`,
  };
}
