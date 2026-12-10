"use client";

import { useMemo } from "react";
import { AppIcon, type AppIconName } from "@/components/AppIcon";
import { requiresManualConfirmation } from "@/lib/compliance/confirmation-gate";
import type { FieldProvenance, ProvenanceAgreement, QaVisualConfirmation } from "@/types/audit";

/** Request dispatched when the Quality Manager triggers "View in document" on a provenance row. */
export interface EvidenceFocusRequest {
  docSlot: 1 | 2 | 3 | 4 | 5;
  page: number | null;
  searchTerm: string;
  fallbackTerm?: string;
  label: string;
  fieldKey: string;
  nonce: number;
}

const AGREEMENT_BADGES: Readonly<
  Record<ProvenanceAgreement, { label: string; icon: AppIconName; badgeClass: string }>
> = {
  CONFLICT: {
    label: "CONFLICT",
    icon: "warning",
    badgeClass: "bg-crimson-soft text-on-crimson-soft border-crimson/40",
  },
  OCR_ONLY: {
    label: "OCR ONLY",
    icon: "document_scanner",
    badgeClass: "bg-ochre-soft text-on-ochre-soft border-ochre/40",
  },
  SINGLE_SOURCE: {
    label: "DETERMINISTIC ONLY",
    icon: "description",
    badgeClass: "bg-surface-subtle text-on-surface border-outline",
  },
  VERIFIED: {
    label: "VERIFIED",
    icon: "verified",
    badgeClass: "bg-sage-soft text-on-sage-soft border-sage/40",
  },
};

function sortPriorityRank(row: FieldProvenance, unlocatable: boolean): number {
  if (row.agreement === "CONFLICT") return 0;
  if (row.agreement === "OCR_ONLY") return 1;
  if (unlocatable || row.page === null) return 2;
  if (row.agreement === "SINGLE_SOURCE") return 3;
  return 4;
}

/**
 * Matches a plain-English QM finding headline/detail to the closest deciding `FieldProvenance` row
 * so clicking "Evidence" focuses the supporting extraction trace row cleanly.
 */
export function findMatchingProvenanceFieldKey(
  title: string,
  detail: string,
  rows: ReadonlyArray<FieldProvenance>
): string | null {
  const text = `${title} ${detail}`.toLowerCase();
  const analyteMatch = rows.find((r) => {
    if (!r.fieldKey.startsWith("doc04.")) return false;
    const token = r.fieldKey.split(".")[1]?.replace(/_/g, " ") ?? "";
    return (
      token.length >= 3 && (text.includes(token) || text.includes(r.label.toLowerCase().split(" ")[0] ?? ""))
    );
  });
  if (analyteMatch) return analyteMatch.fieldKey;
  if (/e-?pht|issue date|expired/i.test(text)) {
    return rows.find((r) => r.fieldKey === "doc04.epht.issueDate")?.fieldKey ?? null;
  }
  if (/harvest/i.test(text)) {
    return rows.find((r) => r.fieldKey === "doc05.harvestDate")?.fieldKey ?? null;
  }
  if (/input|treatment|withdrawal|doc 03/i.test(text)) {
    return rows.find((r) => r.fieldKey.startsWith("doc03."))?.fieldKey ?? null;
  }
  return rows.find((r) => r.fieldKey === "all.farmId")?.fieldKey ?? rows[0]?.fieldKey ?? null;
}

function buildCollapsedSummaryText(decidingRows: ReadonlyArray<FieldProvenance>): string {
  const total = decidingRows.length;
  const verified = decidingRows.filter((r) => r.agreement === "VERIFIED").length;
  const hasDualOrOcr = decidingRows.some(
    (r) => r.agreement === "VERIFIED" || r.agreement === "CONFLICT" || r.agreement === "OCR_ONLY"
  );
  if (hasDualOrOcr) {
    return `${verified} of ${total} deciding values verified by two independent methods`;
  }
  return `${total} of ${total} deciding values extracted (deterministic only)`;
}

function ProvenanceTableRow({
  row,
  isUnlocatable,
  isHighlighted,
  isConfirmed,
  canInspectInSession,
  onToggleConfirm,
  onViewInDocument,
}: {
  row: FieldProvenance;
  isUnlocatable: boolean;
  isHighlighted: boolean;
  isConfirmed: boolean;
  canInspectInSession: boolean;
  onToggleConfirm: (row: FieldProvenance, checked: boolean) => void;
  onViewInDocument: (row: FieldProvenance) => void;
}) {
  const effectiveRow = isUnlocatable ? { ...row, page: null } : row;
  const mustConfirm = requiresManualConfirmation(effectiveRow);
  const badge = AGREEMENT_BADGES[row.agreement];
  const docLocation =
    row.page === null || isUnlocatable
      ? `${row.docName} · Not locatable in document`
      : `${row.docName} · Page ${row.page}`;

  return (
    <tr
      id={`prov-row-${row.fieldKey.replace(/[^a-zA-Z0-9_-]/g, "_")}`}
      tabIndex={-1}
      className={`border-t border-outline/80 align-top transition-colors ${
        isHighlighted ? "bg-terracotta-soft/45" : mustConfirm ? "bg-ochre-soft/25" : "bg-surface-elevated"
      }`}
    >
      <td className="px-3 py-2.5 font-label text-label-sm text-on-surface">{row.label}</td>
      <td className="px-3 py-2.5 font-mono text-mono-sm text-on-surface break-words max-w-[200px]">
        {row.value}
      </td>
      <td className="px-3 py-2.5 font-mono text-[11px] text-on-surface-variant break-words max-w-[180px]">
        <span>{docLocation}</span>
        {(row.page === null || isUnlocatable) && (
          <span className="block font-semibold text-on-crimson-soft mt-0.5">Not locatable in document</span>
        )}
      </td>
      <td className="px-3 py-2.5 font-mono text-[11px] text-on-surface-variant break-words max-w-[240px]">
        {row.rawSnippet || "—"}
      </td>
      <td className="px-3 py-2.5 whitespace-nowrap">
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-mono text-[10px] font-semibold ${badge.badgeClass}`}
        >
          <AppIcon name={badge.icon} className="w-3.5 h-3.5 shrink-0" />
          <span>{badge.label}</span>
        </span>
      </td>
      <td className="px-3 py-2.5">
        <div className="flex flex-col gap-2">
          <button
            type="button"
            disabled={!canInspectInSession}
            onClick={() => onViewInDocument(row)}
            className="inline-flex items-center justify-center gap-1 min-h-[28px] min-w-[28px] px-2.5 py-1 rounded border border-outline bg-surface hover:border-outline-strong disabled:opacity-50 disabled:cursor-not-allowed font-label text-label-sm text-on-surface cursor-pointer whitespace-nowrap"
          >
            <AppIcon name="search" className="w-3.5 h-3.5 shrink-0" />
            <span>View in document</span>
          </button>
          {mustConfirm && (
            <div className="flex flex-col gap-1">
              <label className="inline-flex items-start gap-2 min-h-[24px] font-body text-[12px] text-on-surface cursor-pointer">
                <input
                  type="checkbox"
                  checked={isConfirmed}
                  onChange={(e) => onToggleConfirm(effectiveRow, e.target.checked)}
                  className="mt-0.5 w-5 h-5 min-w-[20px] min-h-[20px] accent-espresso rounded border-outline cursor-pointer"
                />
                <span>I visually confirmed this value in the source document</span>
              </label>
              <span className="font-body text-[11px] text-on-surface-variant">
                If the value is wrong, re-upload a clearer document.
              </span>
            </div>
          )}
        </div>
      </td>
    </tr>
  );
}

/**
 * Collapsible Quality Manager Evidence & Extraction Confidence ledger showing source document,
 * page number, snippet, deterministic cross-extractor agreement, and manual confirmation gates.
 */
export function EvidenceConfidenceSection({
  provenance,
  securityWarnings = [],
  expanded,
  onToggleExpanded,
  confirmations,
  unlocatableFieldKeys,
  highlightedFieldKey,
  canInspectInSession,
  onToggleConfirm,
  onViewInDocument,
}: {
  provenance: ReadonlyArray<FieldProvenance>;
  securityWarnings?: ReadonlyArray<string>;
  expanded: boolean;
  onToggleExpanded: () => void;
  confirmations: ReadonlyArray<QaVisualConfirmation>;
  unlocatableFieldKeys: ReadonlySet<string>;
  highlightedFieldKey: string | null;
  canInspectInSession: boolean;
  onToggleConfirm: (row: FieldProvenance, checked: boolean) => void;
  onViewInDocument: (row: FieldProvenance) => void;
}) {
  const sortedRows = useMemo(
    () =>
      [...provenance].sort(
        (a, b) =>
          sortPriorityRank(a, unlocatableFieldKeys.has(a.fieldKey)) -
          sortPriorityRank(b, unlocatableFieldKeys.has(b.fieldKey))
      ),
    [provenance, unlocatableFieldKeys]
  );

  if (sortedRows.length === 0) return null;

  const decidingRows = sortedRows.filter((r) => r.decidesVerdict);
  const confirmedSet = new Set(confirmations.map((c) => c.fieldKey));
  const summaryLine = buildCollapsedSummaryText(decidingRows);

  return (
    <section
      aria-label="Evidence and extraction confidence"
      className="rounded-lg border border-outline bg-surface p-3.5 flex flex-col gap-3"
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls="evidence-confidence-panel"
        onClick={onToggleExpanded}
        className="w-full min-h-[32px] flex flex-wrap items-center justify-between gap-2 text-left cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-terracotta focus-visible:outline-offset-2"
      >
        <div className="flex items-center gap-2 min-w-0">
          <AppIcon name="fact_check" className="w-[18px] h-[18px] text-espresso shrink-0" />
          <span className="font-title text-title-md text-on-surface">Evidence and extraction confidence</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-mono-sm text-on-surface-variant">{summaryLine}</span>
          <AppIcon
            name={expanded ? "expand_less" : "expand_more"}
            className="w-5 h-5 text-on-surface-variant shrink-0"
          />
        </div>
      </button>

      {expanded && (
        <div id="evidence-confidence-panel" className="flex flex-col gap-2">
          {securityWarnings.length > 0 && (
            <div
              role="status"
              className="rounded border border-ochre/45 bg-ochre-soft/45 px-3 py-2 font-mono text-[11px] text-on-ochre-soft"
            >
              {securityWarnings.join(" · ")}
            </div>
          )}
          <div className="overflow-x-auto rounded border border-outline">
            <table className="w-full text-left border-collapse min-w-[760px]">
              <thead>
                <tr className="bg-surface-subtle text-on-surface-variant font-label text-label-sm uppercase">
                  <th scope="col" className="px-3 py-2">
                    Field
                  </th>
                  <th scope="col" className="px-3 py-2">
                    Value
                  </th>
                  <th scope="col" className="px-3 py-2">
                    Document and page
                  </th>
                  <th scope="col" className="px-3 py-2">
                    Source snippet
                  </th>
                  <th scope="col" className="px-3 py-2">
                    Status
                  </th>
                  <th scope="col" className="px-3 py-2">
                    Verify
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedRows.map((row) => (
                  <ProvenanceTableRow
                    key={row.fieldKey}
                    row={row}
                    isUnlocatable={unlocatableFieldKeys.has(row.fieldKey)}
                    isHighlighted={highlightedFieldKey === row.fieldKey}
                    isConfirmed={confirmedSet.has(row.fieldKey)}
                    canInspectInSession={canInspectInSession}
                    onToggleConfirm={onToggleConfirm}
                    onViewInDocument={onViewInDocument}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
