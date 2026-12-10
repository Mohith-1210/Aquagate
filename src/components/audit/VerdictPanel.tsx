"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { AppIcon } from "@/components/AppIcon";
import {
  EvidenceConfidenceSection,
  findMatchingProvenanceFieldKey,
} from "@/components/audit/EvidenceConfidenceSection";
import { SafeHarvestTimelineCard } from "@/components/audit/SafeHarvestTimelineCard";
import { VerdictFdaDrawer, VerdictSignOffFooter } from "@/components/audit/VerdictFdaAndSignOff";
import { VerdictMarketCards } from "@/components/audit/VerdictMarketCards";
import { updateAuditVisualConfirmations } from "@/lib/client/history-storage";
import {
  areAllRequiredConfirmationsChecked,
  getRequiredConfirmations,
} from "@/lib/compliance/confirmation-gate";
import type { buildQualityManagerBrief } from "@/lib/guidance/qm-guidance";
import type {
  AuditRunResult,
  FdaRefusalsContext,
  FieldProvenance,
  QaVisualConfirmation,
} from "@/types/audit";

const HEADER_TONE = {
  crimson: "bg-crimson-soft border-crimson text-on-crimson-soft",
  sage: "bg-sage-soft border-sage text-on-sage-soft",
  ochre: "bg-ochre-soft border-ochre text-on-ochre-soft",
} as const;

const FINDING_STYLES = {
  critical: {
    dot: "bg-crimson",
    title: "text-on-crimson-soft",
    label: "CRITICAL",
    badge: "bg-crimson-soft text-on-crimson-soft border-crimson/35",
  },
  warning: {
    dot: "bg-ochre",
    title: "text-on-ochre-soft",
    label: "WARNING",
    badge: "bg-ochre-soft text-on-ochre-soft border-ochre/35",
  },
  ok: {
    dot: "bg-sage",
    title: "text-on-sage-soft",
    label: "VERIFIED",
    badge: "bg-sage-soft text-on-sage-soft border-sage/35",
  },
} as const;

const DEST_TONE_STYLES = {
  cleared_all: "bg-sage-soft/75 border-sage/65 text-on-sage-soft",
  partial_split: "bg-ochre-soft/75 border-ochre/65 text-on-ochre-soft",
  blocked_permanent: "bg-crimson-soft/75 border-crimson/65 text-on-crimson-soft",
  hold_recertify: "bg-crimson-soft/75 border-crimson/65 text-on-crimson-soft",
} as const;

function VerdictQmBriefSection({
  qmBrief,
  hasProvenance,
  onFocusFindingEvidence,
}: {
  qmBrief: ReturnType<typeof buildQualityManagerBrief>;
  hasProvenance: boolean;
  onFocusFindingEvidence: (title: string, detail: string) => void;
}) {
  return (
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
            const st = FINDING_STYLES[finding.severity];
            return (
              <li
                key={`${finding.title}-${idx}`}
                className="rounded border border-outline/80 bg-surface-elevated px-3.5 py-2.5 flex items-start gap-2.5"
              >
                <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${st.dot}`} aria-hidden="true" />
                <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`font-mono text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded border ${st.badge}`}
                      >
                        {st.label}
                      </span>
                      <span className={`font-label text-label-lg ${st.title}`}>{finding.title}</span>
                    </div>
                    {hasProvenance && (
                      <button
                        type="button"
                        onClick={() => onFocusFindingEvidence(finding.title, finding.detail)}
                        className="font-mono text-[11px] text-on-terracotta-soft underline hover:opacity-80 min-h-[24px] px-1.5 cursor-pointer rounded"
                      >
                        Evidence
                      </button>
                    )}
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
        className={`rounded-lg border p-4 flex flex-col gap-2 ${DEST_TONE_STYLES[qmBrief.destination.caseType]}`}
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
  );
}

function useProvenanceGateState(activeAudit: AuditRunResult, unlocatableFieldKeys: ReadonlySet<string>) {
  const [confirmations, setConfirmations] = useState<QaVisualConfirmation[]>(
    () => activeAudit.visualConfirmations ?? []
  );
  const [highlightedFieldKey, setHighlightedFieldKey] = useState<string | null>(null);
  const provenanceRows = useMemo(() => activeAudit.provenance ?? [], [activeAudit.provenance]);
  const effectiveProvenance = useMemo(
    () =>
      provenanceRows.map((row) => (unlocatableFieldKeys.has(row.fieldKey) ? { ...row, page: null } : row)),
    [provenanceRows, unlocatableFieldKeys]
  );
  const requiredConfirmations = useMemo(
    () => getRequiredConfirmations(effectiveProvenance),
    [effectiveProvenance]
  );
  const allConfirmed = areAllRequiredConfirmationsChecked(requiredConfirmations, confirmations);
  const hasFlaggedProvenance = requiredConfirmations.length > 0;
  const [evidenceExpanded, setEvidenceExpanded] = useState<boolean>(hasFlaggedProvenance);

  const handleToggleConfirm = useCallback(
    (row: FieldProvenance, checked: boolean) => {
      setConfirmations((prev) => {
        const next = checked
          ? [
              ...prev.filter((c) => c.fieldKey !== row.fieldKey),
              {
                fieldKey: row.fieldKey,
                value: row.value,
                docSlot: row.docSlot,
                page: row.page,
                confirmedAt: new Date().toISOString(),
              },
            ]
          : prev.filter((c) => c.fieldKey !== row.fieldKey);
        updateAuditVisualConfirmations(activeAudit.id, next);
        return next;
      });
    },
    [activeAudit.id]
  );

  const handleFocusFindingEvidence = useCallback(
    (title: string, detail: string) => {
      const targetKey = findMatchingProvenanceFieldKey(title, detail, provenanceRows);
      setEvidenceExpanded(true);
      setHighlightedFieldKey(targetKey);
      if (!targetKey) return;
      const safeId = `prov-row-${targetKey.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
      window.setTimeout(() => {
        const el = document.getElementById(safeId);
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
        el?.focus({ preventScroll: true });
      }, 40);
    },
    [provenanceRows]
  );

  return {
    provenanceRows,
    effectiveProvenance,
    requiredConfirmations,
    allConfirmed,
    hasFlaggedProvenance,
    evidenceExpanded,
    setEvidenceExpanded,
    confirmations,
    highlightedFieldKey,
    handleToggleConfirm,
    handleFocusFindingEvidence,
  };
}

/** Executive compliance verdict panel with market MRL cards, QM decision brief, FDA drawer, and PDF certificate download. */
export function VerdictPanel({
  activeAudit,
  qmBrief,
  fdaContext,
  fdaContextOpen,
  onToggleFdaContext,
  canInspectInSession = false,
  unlocatableFieldKeys = new Set<string>(),
  onViewInDocument,
}: {
  activeAudit: AuditRunResult;
  qmBrief: ReturnType<typeof buildQualityManagerBrief> | null;
  fdaContext: FdaRefusalsContext;
  fdaContextOpen: boolean;
  onToggleFdaContext: () => void;
  canInspectInSession?: boolean;
  unlocatableFieldKeys?: ReadonlySet<string>;
  onViewInDocument?: (row: FieldProvenance) => void;
}) {
  const verdictHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const holdsAllMarkets = Boolean(qmBrief?.destination.eligibleMarketsLabel.startsWith("NONE"));
  const gate = useProvenanceGateState(activeAudit, unlocatableFieldKeys);

  useEffect(() => {
    verdictHeadingRef.current?.focus({ preventScroll: true });
  }, [activeAudit.id]);

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: [0.2, 0, 0, 1] }}
      aria-labelledby="verdict-heading"
      className="bg-surface-elevated border border-outline rounded-lg p-gutter-lg flex flex-col gap-gutter-md"
    >
      <header className={`rounded border p-gutter-md flex flex-col gap-1.5 ${HEADER_TONE[activeAudit.tone]}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1
            id="verdict-heading"
            ref={verdictHeadingRef}
            tabIndex={-1}
            className="font-title text-title-lg focus:outline-none"
          >
            {activeAudit.header}
          </h1>
          {gate.hasFlaggedProvenance && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-elevated border border-current/40 font-mono text-[11px] font-semibold text-on-surface">
              <AppIcon name="warning" className="w-3.5 h-3.5 shrink-0 text-on-ochre-soft" />
              <span>
                PROVISIONAL · Manual verification required: {gate.requiredConfirmations.length} value(s)
              </span>
            </span>
          )}
        </div>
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

      {gate.provenanceRows.length > 0 && (
        <EvidenceConfidenceSection
          provenance={gate.effectiveProvenance}
          securityWarnings={activeAudit.extracted.securityWarnings}
          expanded={gate.evidenceExpanded}
          onToggleExpanded={() => gate.setEvidenceExpanded((v) => !v)}
          confirmations={gate.confirmations}
          unlocatableFieldKeys={unlocatableFieldKeys}
          highlightedFieldKey={gate.highlightedFieldKey}
          canInspectInSession={canInspectInSession}
          onToggleConfirm={gate.handleToggleConfirm}
          onViewInDocument={(row) => onViewInDocument?.(row)}
        />
      )}

      <VerdictMarketCards activeAudit={activeAudit} holdsAllMarkets={holdsAllMarkets} />

      {qmBrief && (
        <VerdictQmBriefSection
          qmBrief={qmBrief}
          hasProvenance={gate.provenanceRows.length > 0}
          onFocusFindingEvidence={gate.handleFocusFindingEvidence}
        />
      )}

      <VerdictFdaDrawer
        fdaContext={fdaContext}
        fdaContextOpen={fdaContextOpen}
        onToggleFdaContext={onToggleFdaContext}
      />

      <VerdictSignOffFooter
        activeAudit={activeAudit}
        allConfirmed={gate.allConfirmed}
        requiredCount={gate.requiredConfirmations.length}
        confirmations={gate.confirmations}
      />
    </motion.section>
  );
}
