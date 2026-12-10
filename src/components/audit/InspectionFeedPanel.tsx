"use client";

import { AppIcon } from "@/components/AppIcon";
import { InspectionRuleComparator } from "@/components/audit/InspectionRuleComparator";
import { LiveElapsedClock } from "@/components/audit/LiveElapsedClock";
import { useEvidenceFocus, type EvidenceFocusContextValue } from "@/hooks/useEvidenceFocus";
import { isFeedRowRevealed, type DocumentScanStatus } from "@/lib/client/scan-reveal";
import type { DocReasoningRow } from "@/lib/guidance/doc-reasoning-rows";
import type { AuditRunResult } from "@/types/audit";

function getToneIcon(tone: DocReasoningRow["statusTone"]): "error" | "warning" | "check_circle" {
  switch (tone) {
    case "crimson":
      return "error";
    case "ochre":
      return "warning";
    case "sage":
      return "check_circle";
  }
}

function getToneTextColor(tone: DocReasoningRow["statusTone"]): string {
  switch (tone) {
    case "crimson":
      return "text-crimson";
    case "ochre":
      return "text-ochre";
    case "sage":
      return "text-sage";
  }
}

function getToneLabel(tone: DocReasoningRow["statusTone"]): string {
  switch (tone) {
    case "crimson":
      return "FLAG";
    case "ochre":
      return "DELAY";
    case "sage":
      return "VERIFIED";
  }
}

function getToneComparisonColor(tone: DocReasoningRow["statusTone"]): string {
  switch (tone) {
    case "crimson":
      return "text-on-crimson-soft font-semibold";
    case "ochre":
      return "text-on-ochre-soft font-semibold";
    case "sage":
      return "text-on-sage-soft";
  }
}

function ReasoningRowStatusIcon({
  isActive,
  showFindingText,
  tone,
}: {
  isActive: boolean;
  showFindingText: boolean;
  tone: DocReasoningRow["statusTone"];
}) {
  if (isActive && !showFindingText) {
    return (
      <AppIcon name="progress_activity" className="w-4 h-4 text-terracotta mt-0.5 shrink-0 animate-spin" />
    );
  }
  if (showFindingText) {
    return (
      <AppIcon name={getToneIcon(tone)} className={`w-4 h-4 mt-0.5 shrink-0 ${getToneTextColor(tone)}`} />
    );
  }
  return (
    <AppIcon name="radio_button_unchecked" className="w-4 h-4 text-on-surface-variant mt-0.5 shrink-0" />
  );
}

function ReasoningRowEvidenceActions({
  row,
  isInteractive,
  isUnlocatable,
  onShowEvidence,
}: {
  row: DocReasoningRow;
  isInteractive: boolean;
  isUnlocatable: boolean;
  onShowEvidence?: () => void;
}) {
  if (row.findingIds.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 pt-1">
      {onShowEvidence && (
        <button
          type="button"
          data-evidence-trigger="true"
          disabled={!isInteractive}
          aria-disabled={!isInteractive ? "true" : undefined}
          onClick={onShowEvidence}
          aria-label={`Show evidence for ${row.header}`}
          className={`min-h-[24px] min-w-[24px] px-2 py-0.5 rounded border font-mono text-[10px] transition-colors ${
            isInteractive
              ? "border-terracotta/50 bg-terracotta-soft text-on-terracotta-soft hover:border-terracotta cursor-pointer"
              : "border-outline/50 bg-surface-subtle text-on-surface-variant opacity-55 cursor-not-allowed"
          }`}
        >
          Show evidence
        </button>
      )}
      {isUnlocatable && (
        <span className="inline-flex items-center px-1.5 py-0.5 rounded border border-ochre/55 bg-ochre-soft font-mono text-[10px] text-on-ochre-soft">
          Exact coordinates unavailable — verify directly on PDF
        </span>
      )}
    </div>
  );
}

function ReasoningRowCard({
  row,
  isDone,
  isActive,
  showFindingText,
  sessionKey,
  totalMs,
  isRunning,
  isInteractive,
  isUnlocatable,
  onShowEvidence,
}: {
  row: DocReasoningRow;
  isDone: boolean;
  isActive: boolean;
  showFindingText: boolean;
  sessionKey: number;
  totalMs: number;
  isRunning: boolean;
  isInteractive: boolean;
  isUnlocatable: boolean;
  onShowEvidence?: () => void;
}) {
  const cardToneClass = isActive
    ? "border-terracotta/70 bg-surface shadow-2xs"
    : isDone
      ? "border-outline bg-surface/65"
      : "border-outline/45 bg-surface/40";
  const showClock = isActive && !showFindingText;

  return (
    <div
      className={`rounded-md border px-3 py-2.5 flex items-start gap-2.5 transition-all duration-200 ${cardToneClass}`}
    >
      <ReasoningRowStatusIcon isActive={isActive} showFindingText={showFindingText} tone={row.statusTone} />

      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10.5px] font-semibold text-on-surface truncate">{row.header}</span>
          {showClock ? (
            <LiveElapsedClock
              sessionKey={sessionKey}
              isRunning={isRunning}
              totalMs={totalMs}
              className="font-mono text-[10px] text-on-surface-variant tabular-nums shrink-0"
            />
          ) : (
            <span className="font-mono text-[10px] text-on-surface-variant tabular-nums shrink-0">
              {showFindingText ? getToneLabel(row.statusTone) : "Queued"}
            </span>
          )}
        </div>

        {showFindingText ? (
          <>
            <p className="font-mono text-[11px] leading-snug text-on-surface break-words">{row.extracted}</p>
            <p
              className={`font-mono text-[10.5px] leading-snug break-words ${
                isDone ? getToneComparisonColor(row.statusTone) : "text-on-surface-variant"
              }`}
            >
              {row.comparison}
            </p>
            <ReasoningRowEvidenceActions
              row={row}
              isInteractive={isInteractive}
              isUnlocatable={isUnlocatable}
              onShowEvidence={onShowEvidence}
            />
          </>
        ) : (
          <p className="font-mono text-[10.5px] text-on-surface-variant">
            {isActive ? "Matching extracted values to document text layer…" : "Awaiting inspection sequence…"}
          </p>
        )}
      </div>
    </div>
  );
}

function deriveFeedRowViewState(params: {
  row: DocReasoningRow;
  auditResult: AuditRunResult | null;
  activeDocIndex: number;
  scanStatus: DocumentScanStatus;
  locatedFindingIds: ReadonlySet<string>;
  revealedIds: ReadonlySet<string>;
  isRunning: boolean;
  isFinished: boolean;
  focusCtx: EvidenceFocusContextValue | null;
}) {
  const {
    row,
    auditResult,
    activeDocIndex,
    scanStatus,
    locatedFindingIds,
    revealedIds,
    isRunning,
    isFinished,
    focusCtx,
  } = params;
  const unlocked = isFeedRowRevealed({
    docIndex: row.docIdx,
    activeDocIndex,
    status: isFinished ? "ALL_DONE" : scanStatus,
    rowFindingIds: row.findingIds,
    locatedFindingIds,
    revealedIds,
  });
  const showFindingText = Boolean(auditResult) && (unlocked || isFinished);
  const docFinished = row.docIdx < activeDocIndex || isFinished || scanStatus === "DOC_DONE";
  const isDone = Boolean(auditResult) && (docFinished || unlocked);
  const isActive = !isDone && row.docIdx === activeDocIndex && isRunning;
  const primaryFindingId = row.findingIds.at(0);
  const docSlot = (row.docIdx + 1) as 1 | 2 | 3 | 4 | 5;
  return {
    isDone,
    isActive,
    showFindingText,
    isInteractive: Boolean(focusCtx?.isInteractive),
    isUnlocatable: Boolean(primaryFindingId && focusCtx?.unlocatableIds.has(primaryFindingId)),
    onShowEvidence:
      primaryFindingId && focusCtx
        ? () => focusCtx.focusEvidence(primaryFindingId, { docSlot, label: row.header })
        : undefined,
  };
}

/** Accessible right-panel live agent reasoning feed + 4-rule comparator locked to beam reveal state. */
export function InspectionFeedPanel({
  reasoningSteps,
  auditResult,
  activeDocIndex,
  scanStatus,
  locatedFindingIds,
  revealedIds,
  sessionKey,
  totalMs,
  isRunning,
  isFinished,
}: {
  reasoningSteps: DocReasoningRow[];
  auditResult: AuditRunResult | null;
  activeDocIndex: number;
  scanStatus: DocumentScanStatus;
  locatedFindingIds: ReadonlySet<string>;
  revealedIds: ReadonlySet<string>;
  sessionKey: number;
  totalMs: number;
  isRunning: boolean;
  isFinished: boolean;
}) {
  const focusCtx = useEvidenceFocus();
  const activeStep = reasoningSteps.at(activeDocIndex);
  const liveStatusAnnouncement =
    isFinished && auditResult
      ? `Inspection complete: ${auditResult.verdictStatus}.`
      : activeStep
        ? `${activeStep.header}: ${scanStatus}.`
        : "Inspecting uploaded dossier.";

  return (
    <div
      role="region"
      aria-label="Live Agent Reasoning Feed"
      tabIndex={0}
      className="flex flex-col min-h-0 justify-between gap-3 bg-surface-elevated p-4 overflow-y-auto focus-visible:outline-2 focus-visible:outline-terracotta focus-visible:outline-offset-[-2px]"
    >
      <p className="sr-only" aria-live="polite">
        {liveStatusAnnouncement}
      </p>

      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-outline">
          <span className="font-label text-label-sm uppercase tracking-wider text-on-surface-variant">
            Live Agent Reasoning Feed
          </span>
          {auditResult ? (
            <span aria-live="off" className="font-mono text-[10px] text-on-terracotta-soft tabular-nums">
              {auditResult.extracted.extractionSource} · Live
            </span>
          ) : (
            <LiveElapsedClock
              sessionKey={sessionKey}
              isRunning={isRunning}
              totalMs={totalMs}
              prefix="Running "
              className="font-mono text-[10px] text-on-terracotta-soft tabular-nums"
            />
          )}
        </div>

        <div className="flex flex-col gap-2">
          {reasoningSteps.map((row) => {
            const view = deriveFeedRowViewState({
              row,
              auditResult,
              activeDocIndex,
              scanStatus,
              locatedFindingIds,
              revealedIds,
              isRunning,
              isFinished,
              focusCtx,
            });
            return (
              <ReasoningRowCard
                key={row.docIdx}
                row={row}
                {...view}
                sessionKey={sessionKey}
                totalMs={totalMs}
                isRunning={isRunning}
              />
            );
          })}
        </div>
      </div>

      <InspectionRuleComparator
        auditResult={auditResult}
        activeDocIndex={activeDocIndex}
        docCompleted={scanStatus === "DOC_DONE" || scanStatus === "ALL_DONE"}
        isFinished={isFinished}
      />
    </div>
  );
}
