"use client";

import { useState } from "react";
import { AppIcon } from "@/components/AppIcon";
import { formatTonnageMt } from "@/lib/guidance/qm-guidance";
import type { AuditRunResult, FdaRefusalsContext, QaVisualConfirmation } from "@/types/audit";

/** Collapsible US FDA seafood import refusals context drawer for the verdict footer. */
export function VerdictFdaDrawer({
  fdaContext,
  fdaContextOpen,
  onToggleFdaContext,
}: {
  fdaContext: FdaRefusalsContext;
  fdaContextOpen: boolean;
  onToggleFdaContext: () => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-expanded={fdaContextOpen}
          aria-controls="fda-refusals-drawer"
          onClick={onToggleFdaContext}
          className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-surface border border-outline hover:border-outline-strong text-on-surface font-label text-label-sm transition-colors duration-state-change ease-out cursor-pointer"
        >
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${fdaContext.source === "live-fda-api" ? "bg-sage" : "bg-ochre"}`}
            aria-hidden="true"
          />
          <span>Live US FDA Border Refusals Context</span>
          <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-surface-subtle text-on-surface-variant">
            {fdaContext.source === "live-fda-api" ? "Live API" : "FDA Cache"}
          </span>
          <AppIcon
            name={fdaContextOpen ? "expand_less" : "expand_more"}
            className="w-4 h-4 text-on-surface-variant"
          />
        </button>
      </div>

      {fdaContextOpen && (
        <div
          id="fda-refusals-drawer"
          className="rounded-lg border border-outline bg-surface p-3.5 flex flex-col gap-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-outline pb-2">
            <span className="font-mono text-mono-sm text-on-surface font-semibold">
              {fdaContext.sourceLabel} · Active Alerts {fdaContext.activeAlerts.join(", ")}
            </span>
            <span className="font-mono text-[11px] text-on-surface-variant">
              Checked: {fdaContext.checkedAt}
            </span>
          </div>
          <div className="divide-y divide-outline">
            {fdaContext.recentRefusals.map((ref, idx) => (
              <div
                key={`${ref.importAlert}-${idx}`}
                className="py-2 grid grid-cols-1 sm:grid-cols-12 gap-1.5 sm:gap-3 items-baseline text-body-sm"
              >
                <div className="sm:col-span-2 font-mono text-mono-sm text-on-crimson-soft font-semibold">
                  IA {ref.importAlert}
                </div>
                <div className="sm:col-span-4 font-body text-on-surface font-medium">{ref.substance}</div>
                <div className="sm:col-span-3 font-body text-on-surface-variant">
                  {ref.origin} · {ref.refusalDate}
                </div>
                <div className="sm:col-span-3 font-mono text-[11px] text-on-surface-variant sm:text-right">
                  {ref.action}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Quality Manager QA attestation box paired with the confirmation-gated Compliance Certificate button. */
export function VerdictSignOffFooter({
  activeAudit,
  allConfirmed,
  requiredCount,
  confirmations,
}: {
  activeAudit: AuditRunResult;
  allConfirmed: boolean;
  requiredCount: number;
  confirmations: QaVisualConfirmation[];
}) {
  const [qaReviewerName, setQaReviewerName] = useState("");
  const [qaAttested, setQaAttested] = useState(false);
  const [qaAttestedAt, setQaAttestedAt] = useState<string | undefined>(undefined);

  return (
    <>
      <div className="rounded-lg border border-outline bg-surface-subtle p-3.5 flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-mono-sm font-semibold uppercase tracking-wider text-on-surface">
            Quality Manager QA Sign-Off &amp; Advisory Boundary
          </span>
          <span className="font-body text-[12px] text-on-surface-variant">
            Decision-support screening — statutory export release remains under licensed QM / MPEDA authority.
          </span>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <label className="inline-flex items-center gap-2 font-body text-body-sm text-on-surface cursor-pointer">
            <input
              type="checkbox"
              checked={qaAttested}
              onChange={(e) => {
                const checked = e.target.checked;
                setQaAttested(checked);
                setQaAttestedAt(checked ? new Date().toISOString().slice(0, 10) : undefined);
              }}
              className="w-4 h-4 accent-espresso rounded border-outline"
            />
            <span>I confirm I have reviewed primary PDFs &amp; attest this final lot determination</span>
          </label>
          <div className="sm:ml-auto flex items-center gap-2">
            <label
              htmlFor="qm-reviewer-input"
              className="font-mono text-mono-sm text-on-surface-variant shrink-0"
            >
              QM Reviewer / ID:
            </label>
            <input
              id="qm-reviewer-input"
              type="text"
              value={qaReviewerName}
              onChange={(e) => setQaReviewerName(e.target.value)}
              placeholder="e.g. Dr. R. Nair (MPEDA-QM)"
              className="px-2.5 py-1 rounded border border-outline bg-surface font-body text-body-sm text-on-surface placeholder:text-on-surface-variant/60 w-56"
            />
          </div>
        </div>
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-gutter-sm pt-gutter-sm border-t border-outline">
        <div className="flex flex-col gap-0.5">
          <span className="font-mono text-mono-sm text-on-surface-variant">
            {activeAudit.lotId} · {activeAudit.farmId} ·{" "}
            {formatTonnageMt(activeAudit.extracted.tonnageMt, activeAudit.extracted.tonnageVerified)} ·
            Auto-saved to History
          </span>
          {activeAudit.sha256Seal && (
            <span className="font-mono text-[10px] text-on-surface-variant">
              SHA-256 Seal: {activeAudit.sha256Seal.slice(0, 24)}…
            </span>
          )}
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <button
            type="button"
            disabled={!allConfirmed}
            aria-disabled={!allConfirmed}
            onClick={() => {
              if (!allConfirmed) return;
              void import("@/lib/report/report-pdf").then(({ downloadAuditPdfReport }) =>
                downloadAuditPdfReport(activeAudit, {
                  reviewerName: qaReviewerName.trim() || undefined,
                  attested: qaAttested,
                  attestedAt: qaAttestedAt,
                  visualConfirmations: confirmations,
                })
              );
            }}
            className="inline-flex items-center justify-center gap-gutter-sm px-6 py-2.5 rounded-full bg-espresso text-on-espresso hover:bg-espresso-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors duration-state-change ease-out cursor-pointer"
          >
            <AppIcon name="picture_as_pdf" className="w-[18px] h-[18px]" />
            <span className="font-label text-label-lg">
              Download Final PDF Report (Compliance Certificate)
            </span>
          </button>
          {!allConfirmed && (
            <p role="status" aria-live="polite" className="font-body text-[12px] text-on-crimson-soft">
              Confirm all {requiredCount} flagged value(s) above to unlock Compliance Certificate download.
            </p>
          )}
        </div>
      </footer>
    </>
  );
}
