"use client";

import React, { useState } from "react";
import { motion } from "framer-motion";
import { AppIcon } from "@/components/AppIcon";
import { MarketMrlThresholdBar } from "@/components/audit/MarketMrlThresholdBar";
import { SafeHarvestTimelineCard } from "@/components/audit/SafeHarvestTimelineCard";
import { buildQualityManagerBrief, formatTonnageMt } from "@/lib/guidance/qm-guidance";
import { downloadAuditPdfReport } from "@/lib/report/report-pdf";
import type { AuditRunResult, FdaRefusalsContext } from "@/types/audit";

const HEADER_TONE = {
  crimson: "bg-crimson-soft border-crimson text-on-crimson-soft",
  sage: "bg-sage-soft border-sage text-on-sage-soft",
  ochre: "bg-ochre-soft border-ochre text-on-ochre-soft",
} as const;

const PILL_TONE = {
  crimson: "bg-crimson-soft text-on-crimson-soft",
  sage: "bg-sage-soft text-on-sage-soft",
  ochre: "bg-ochre-soft text-on-ochre-soft",
} as const;

function getPillToneClass(tone: "crimson" | "sage" | "ochre"): string {
  switch (tone) {
    case "crimson":
      return PILL_TONE.crimson;
    case "sage":
      return PILL_TONE.sage;
    case "ochre":
      return PILL_TONE.ochre;
  }
}

/** Executive compliance verdict panel with market MRL cards, QM decision brief, FDA drawer, and PDF certificate download. */
export function VerdictPanel({
  activeAudit,
  qmBrief,
  fdaContext,
  fdaContextOpen,
  onToggleFdaContext,
}: {
  activeAudit: AuditRunResult;
  qmBrief: ReturnType<typeof buildQualityManagerBrief> | null;
  fdaContext: FdaRefusalsContext;
  fdaContextOpen: boolean;
  onToggleFdaContext: () => void;
}) {
  const [qaReviewerName, setQaReviewerName] = useState("");
  const [qaAttested, setQaAttested] = useState(false);
  const [qaAttestedAt, setQaAttestedAt] = useState<string | undefined>(undefined);

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: [0.2, 0, 0, 1] }}
      aria-labelledby="verdict-heading"
      className="bg-surface-elevated border border-outline rounded-lg p-gutter-lg flex flex-col gap-gutter-md"
    >
      <header className={`rounded border p-gutter-md flex flex-col gap-1 ${HEADER_TONE[activeAudit.tone]}`}>
        <h1 id="verdict-heading" className="font-title text-title-lg">
          {activeAudit.header}
        </h1>
        <p className="font-body text-body-sm text-pretty">{activeAudit.summary}</p>
      </header>

      {activeAudit.integrityAlert?.detected && (
        <div
          role="alert"
          className="rounded-lg border-2 border-crimson bg-crimson-soft/80 px-4 py-3.5 flex flex-col gap-2"
        >
          <div className="flex items-center gap-2">
            <AppIcon name="fact_check" className="w-5 h-5 text-crimson shrink-0" />
            <h2 className="font-title text-title-md text-on-crimson-soft">
              Document Integrity Mismatch Alert
            </h2>
          </div>
          <ul className="space-y-1.5 pl-7">
            {activeAudit.integrityAlert.conflicts.map((conflict, idx) => (
              <li key={idx} className="font-body text-body-sm text-on-crimson-soft">
                <span className="font-semibold">{conflict.field}:</span> {conflict.details}{" "}
                <span className="font-mono text-[11px] opacity-85">
                  [{conflict.conflictingFiles.join(" · ")}]
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {activeAudit.verdictStatus === "Blocked" && (
        <div
          role="status"
          className="rounded-lg border border-crimson/55 bg-crimson-soft/75 px-4 py-3 flex items-start gap-3"
        >
          <AppIcon name="shield_locked" className="w-5 h-5 text-crimson mt-0.5 shrink-0" />
          <div className="flex flex-col gap-0.5">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-on-crimson-soft">
              Financial Risk Prevented
            </span>
            <p className="font-body text-body-md font-semibold text-on-crimson-soft">
              ~₹{(activeAudit.preventedLossInrCr || 1.14).toFixed(2)} Cr avg container loss &amp; US FDA DWPE
              Red List risk avoided — Lok Sabha Q.2565
            </p>
          </div>
        </div>
      )}

      {activeAudit.safeHarvestTimeline?.required && (
        <SafeHarvestTimelineCard timeline={activeAudit.safeHarvestTimeline} audit={activeAudit} />
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-sm items-stretch">
        {activeAudit.markets.map((m) => {
          const holdsAllMarkets = Boolean(
            qmBrief && qmBrief.destination.eligibleMarketsLabel.startsWith("NONE")
          );
          const isRecertHold =
            activeAudit.verdictLabel === "HOLD — RE-CERTIFICATION REQUIRED" ||
            activeAudit.verdictStatus === "Blocked";
          const heldOverPass = holdsAllMarkets && m.status === "Pass";
          const heldOverDelay = holdsAllMarkets && isRecertHold && m.status === "Delay";
          const displayStatus = heldOverPass || heldOverDelay ? (isRecertHold ? "Fail" : "Delay") : m.status;
          const displayTone = heldOverPass || heldOverDelay ? (isRecertHold ? "crimson" : "ochre") : m.tone;
          const displayReason = heldOverPass
            ? `Residue limit met (${m.measured}) — export HELD pending lot clearance`
            : heldOverDelay
              ? `${m.reason}; HELD pending dossier verification`
              : m.reason;
          const displayMarket =
            heldOverPass || heldOverDelay
              ? { ...m, status: displayStatus, tone: displayTone, reason: displayReason }
              : m;

          return (
            <div
              key={m.code}
              className="bg-surface border border-outline rounded p-gutter-sm flex flex-col justify-between gap-gutter-xs h-full"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-label text-label-lg text-on-surface">{m.name}</span>
                <span
                  className={`px-2 py-0.5 rounded-full font-label text-label-sm shrink-0 ${getPillToneClass(displayTone)}`}
                >
                  {displayStatus}
                </span>
              </div>
              <div className="font-mono text-mono-sm text-on-surface tabular-nums pt-1 border-t border-outline">
                <div>{m.measured}</div>
                <div className="text-on-surface-variant">Limit: {m.limit}</div>
              </div>
              <MarketMrlThresholdBar market={displayMarket} />
              <p className="font-body text-body-sm text-on-surface-variant pt-1 border-t border-outline">
                {displayReason}
              </p>
            </div>
          );
        })}
      </div>

      {qmBrief && (
        <div className="flex flex-col gap-gutter-md pt-1">
          <section
            aria-label="What was found"
            className="rounded-lg border border-outline bg-surface p-4 flex flex-col gap-2.5"
          >
            <div className="flex items-center gap-2">
              <AppIcon name="assignment" className="w-[18px] h-[18px] text-espresso shrink-0" />
              <h2 className="font-title text-title-md text-on-surface">
                What Was Found — Plain-English Audit Findings
              </h2>
            </div>
            <ul className="space-y-2">
              {qmBrief.findings.map((finding, idx) => {
                const dotClass =
                  finding.severity === "critical"
                    ? "bg-crimson"
                    : finding.severity === "warning"
                      ? "bg-ochre"
                      : "bg-sage";
                const titleClass =
                  finding.severity === "critical"
                    ? "text-on-crimson-soft"
                    : finding.severity === "warning"
                      ? "text-on-ochre-soft"
                      : "text-on-sage-soft";
                const severityLabel =
                  finding.severity === "critical"
                    ? "CRITICAL"
                    : finding.severity === "warning"
                      ? "WARNING"
                      : "VERIFIED";
                const badgeClass =
                  finding.severity === "critical"
                    ? "bg-crimson-soft text-on-crimson-soft border-crimson/35"
                    : finding.severity === "warning"
                      ? "bg-ochre-soft text-on-ochre-soft border-ochre/35"
                      : "bg-sage-soft text-on-sage-soft border-sage/35";
                return (
                  <li
                    key={`${finding.title}-${idx}`}
                    className="rounded border border-outline/80 bg-surface-elevated px-3.5 py-2.5 flex items-start gap-2.5"
                  >
                    <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${dotClass}`} aria-hidden="true" />
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`font-mono text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded border ${badgeClass}`}
                        >
                          {severityLabel}
                        </span>
                        <span className={`font-label text-label-lg ${titleClass}`}>{finding.title}</span>
                      </div>
                      <p className="font-body text-body-sm text-on-surface leading-relaxed text-pretty">
                        {finding.detail}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          <section
            aria-label="Where can this lot be exported"
            className={`rounded-lg border p-4 flex flex-col gap-2 ${
              qmBrief.destination.caseType === "cleared_all"
                ? "bg-sage-soft/75 border-sage/65 text-on-sage-soft"
                : qmBrief.destination.caseType === "partial_split"
                  ? "bg-ochre-soft/75 border-ochre/65 text-on-ochre-soft"
                  : "bg-crimson-soft/75 border-crimson/65 text-on-crimson-soft"
            }`}
          >
            <div className="flex items-center gap-2">
              <AppIcon name="public" className="w-[19px] h-[19px] shrink-0" />
              <h2 className="font-title text-title-md">Where Can This Lot Be Exported?</h2>
            </div>
            <p className="font-body text-body-md font-semibold">{qmBrief.destination.headline}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-body-sm">
              <div className="rounded border border-current/20 bg-surface-elevated/85 px-3 py-2 text-on-surface">
                <span className="font-mono text-[10px] uppercase tracking-wider text-on-surface-variant block">
                  Eligible Export Markets
                </span>
                <span className="font-medium">{qmBrief.destination.eligibleMarketsLabel}</span>
              </div>
              <div className="rounded border border-current/20 bg-surface-elevated/85 px-3 py-2 text-on-surface">
                <span className="font-mono text-[10px] uppercase tracking-wider text-on-surface-variant block">
                  Blocked / Held Markets
                </span>
                <span className="font-medium">{qmBrief.destination.blockedMarketsLabel}</span>
              </div>
            </div>
            <p className="font-body text-body-sm leading-relaxed text-pretty pt-0.5">
              {qmBrief.destination.explanation}
            </p>
          </section>

          <section
            aria-label="Required next steps for quality manager"
            className="rounded-lg border border-outline bg-surface p-4 flex flex-col gap-2.5"
          >
            <div className="flex items-center gap-2">
              <AppIcon name="checklist" className="w-[18px] h-[18px] text-terracotta shrink-0" />
              <h2 className="font-title text-title-md text-on-surface">
                Required Next Steps for Quality Manager
              </h2>
            </div>
            <ol className="space-y-1.5">
              {qmBrief.nextSteps.map((step, idx) => (
                <li
                  key={idx}
                  className="flex items-start gap-2.5 font-body text-body-sm text-on-surface leading-relaxed"
                >
                  <span className="font-mono text-mono-sm font-semibold px-2 py-0.5 rounded bg-surface-elevated border border-outline text-on-terracotta-soft shrink-0">
                    {idx + 1}
                  </span>
                  <span className="text-pretty">{step}</span>
                </li>
              ))}
            </ol>
          </section>
        </div>
      )}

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

      <div className="rounded-lg border border-outline bg-surface-subtle p-3.5 flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-mono-sm font-semibold uppercase tracking-wider text-on-surface">
            Quality Manager QA Sign-Off & Advisory Boundary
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
        <button
          type="button"
          onClick={() => {
            void downloadAuditPdfReport(activeAudit, {
              reviewerName: qaReviewerName.trim() || undefined,
              attested: qaAttested,
              attestedAt: qaAttestedAt,
            });
          }}
          className="inline-flex items-center justify-center gap-gutter-sm px-6 py-2.5 rounded-full bg-espresso text-on-espresso hover:bg-espresso-hover transition-colors duration-state-change ease-out cursor-pointer"
        >
          <AppIcon name="picture_as_pdf" className="w-[18px] h-[18px]" />
          <span className="font-label text-label-lg">Download Final PDF Report</span>
        </button>
      </footer>
    </motion.section>
  );
}
