/**
 * @module compliance/confirmation-gate
 * Pure deterministic helper determining which extracted fields require visual Quality Manager confirmation.
 */
import type { FieldProvenance, QaVisualConfirmation } from "@/types/audit";

/**
 * Returns `true` when a verdict-deciding field has conflicting extractors, OCR-only provenance,
 * or could not be located on a digital page (`page === null`).
 * `SINGLE_SOURCE` deterministic rows remain informational so CI/offline audits are not gated.
 */
export function requiresManualConfirmation(row: FieldProvenance): boolean {
  if (!row.decidesVerdict) return false;
  return row.agreement === "CONFLICT" || row.agreement === "OCR_ONLY" || row.page === null;
}

/** Returns all provenance rows requiring explicit Quality Manager visual confirmation prior to PDF export. */
export function getRequiredConfirmations(provenance: ReadonlyArray<FieldProvenance>): FieldProvenance[] {
  return provenance.filter(requiresManualConfirmation);
}

/** Returns `true` when every required provenance row has a matching recorded confirmation. */
export function areAllRequiredConfirmationsChecked(
  required: ReadonlyArray<FieldProvenance>,
  confirmed: ReadonlyArray<QaVisualConfirmation>
): boolean {
  if (required.length === 0) return true;
  const confirmedKeys = new Set(confirmed.map((c) => c.fieldKey));
  return required.every((row) => confirmedKeys.has(row.fieldKey));
}
