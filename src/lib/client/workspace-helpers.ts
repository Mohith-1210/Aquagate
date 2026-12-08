import fdaFallback from "@/data/fda-refusals-fallback.json";
import type { UploadedDocumentItem } from "@/lib/client/directory-upload";
import { MANDATORY_DOC_KEYS } from "@/lib/extraction/doc-taxonomy";
import type { AuditRunResult, FdaRefusalsContext, MandatoryDocKey } from "@/types/audit";

/** Rotating composer greeting headings displayed before an audit runs. */
export const WORKSPACE_GREETINGS = [
  "Ready to clear the next shipment?",
  "Which pond lot are we verifying today?",
  "Drop pre-harvest records to verify compliance.",
] as const;

/** `sessionStorage` flag tracking dismissal of the first-visit Required Docs Guide modal. */
export const DOCS_GUIDE_DISMISSED_KEY = "aquagate_docs_guide_dismissed_v1";
const GREETING_STORAGE_KEY = "aquagate_greeting_idx_v1";

/** Returns `true` when all 5 mandatory pre-harvest slots have at least one assigned upload. */
export function allMandatorySlotsCovered(items: UploadedDocumentItem[]): boolean {
  const covered = new Set(
    items.map((d) => d.docType).filter((k): k is MandatoryDocKey => k !== "unrecognized")
  );
  return MANDATORY_DOC_KEYS.every((k) => covered.has(k));
}

/** Advances and persists the rotated composer greeting index in `sessionStorage`. */
export function rotateStoredGreetingIdx(): number {
  try {
    const stored = window.sessionStorage.getItem(GREETING_STORAGE_KEY);
    const nextIdx = stored === null ? 0 : (Number(stored) + 1) % WORKSPACE_GREETINGS.length;
    window.sessionStorage.setItem(GREETING_STORAGE_KEY, String(nextIdx));
    return nextIdx;
  } catch {
    return 0;
  }
}

/** Saves a rotated greeting index in `sessionStorage` when manually advancing composer state. */
export function computeNextGreetingIdx(prev: number): number {
  const next = (prev + 1) % WORKSPACE_GREETINGS.length;
  try {
    window.sessionStorage.setItem(GREETING_STORAGE_KEY, String(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

/** Derives fallback US FDA refusals context when opening saved or freshly run audits. */
export function resolveAuditFdaContext(activeAudit: AuditRunResult | null): FdaRefusalsContext {
  return (
    activeAudit?.fdaContext ?? {
      source: "local-fallback-cache",
      sourceLabel: `FDA Refusals Cache (${fdaFallback.cachedAt})`,
      checkedAt: activeAudit?.timestamp ?? fdaFallback.cachedAt,
      activeAlerts: fdaFallback.activeAlerts.map((a) => a.importAlert),
      recentRefusals: fdaFallback.recentRefusals,
    }
  );
}
