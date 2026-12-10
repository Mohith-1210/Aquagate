"use client";

import { AppIcon } from "@/components/AppIcon";
import { InspectionRuleComparator } from "@/components/audit/InspectionRuleComparator";
import { LiveElapsedClock } from "@/components/audit/LiveElapsedClock";
import { isFeedRowRevealed, type DocumentScanStatus } from "@/lib/client/scan-reveal";
import type { DocReasoningRow } from "@/lib/guidance/doc-reasoning-rows";
import type { AuditRunResult } from "@/types/audit";

const TONE_ICON: Record<DocReasoningRow["statusTone"], "error" | "warning" | "check_circle"> = {
  crimson: "error",
  ochre: "warning",
  sage: "check_circle",
};

const TONE_TEXT_COLOR: Record<DocReasoningRow["statusTone"], string> = {
  crimson: "text-crimson",
  ochre: "text-ochre",
  sage: "text-sage",
};

const TONE_LABEL: Record<DocReasoningRow["statusTone"], string> = {
  crimson: "FLAG",
  ochre: "DELAY",
  sage: "VERIFIED",
};

const TONE_COMPARISON_COLOR: Record<DocReasoningRow["statusTone"], string> = {
  crimson: "text-on-crimson-soft font-semibold",
  ochre: "text-on-ochre-soft font-semibold",
  sage: "text-on-sage-soft",
};

function ReasoningRowCard({
  row,
  isDone,
  isActive,
  showFindingText,
  sessionKey,
  totalMs,
  isRunning,
}: {
  row: DocReasoningRow;
  isDone: boolean;
  isActive: boolean;
  showFindingText: boolean;
  sessionKey: number;
  totalMs: number;
  isRunning: boolean;
}) {
  const cardToneClass = isActive
    ? "border-terracotta/70 bg-surface shadow-2xs"
    : isDone
      ? "border-outline bg-surface/65"
      : "border-outline/45 bg-surface/40";

  return (
    <div
      className={`rounded-md border px-3 py-2.5 flex items-start gap-2.5 transition-all duration-200 ${cardToneClass}`}
    >
      {isActive && !showFindingText ? (
        <AppIcon name="progress_activity" className="w-4 h-4 text-terracotta mt-0.5 shrink-0 animate-spin" />
      ) : showFindingText ? (
        <AppIcon
          name={TONE_ICON[row.statusTone]}
          className={`w-4 h-4 mt-0.5 shrink-0 ${TONE_TEXT_COLOR[row.statusTone]}`}
        />
      ) : (
        <AppIcon name="radio_button_unchecked" className="w-4 h-4 text-on-surface-variant mt-0.5 shrink-0" />
      )}

      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10.5px] font-semibold text-on-surface truncate">{row.header}</span>
          {isActive && !showFindingText ? (
            <LiveElapsedClock
              sessionKey={sessionKey}
              isRunning={isRunning}
              totalMs={totalMs}
              className="font-mono text-[10px] text-on-surface-variant tabular-nums shrink-0"
            />
          ) : (
            <span className="font-mono text-[10px] text-on-surface-variant tabular-nums shrink-0">
              {showFindingText ? TONE_LABEL[row.statusTone] : "Queued"}
            </span>
          )}
        </div>

        {showFindingText ? (
          <>
            <p className="font-mono text-[11px] leading-snug text-on-surface break-words">{row.extracted}</p>
            <p
              className={`font-mono text-[10.5px] leading-snug break-words ${
                isDone ? TONE_COMPARISON_COLOR[row.statusTone] : "text-on-surface-variant"
              }`}
            >
              {row.comparison}
            </p>
          </>
        ) : isActive ? (
          <p className="font-mono text-[10.5px] text-on-surface-variant">
            Matching extracted values to document text layer…
          </p>
        ) : (
          <p className="font-mono text-[10.5px] text-on-surface-variant">Awaiting inspection sequence…</p>
        )}
      </div>
    </div>
  );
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
            const unlocked = isFeedRowRevealed({
              docIndex: row.docIdx,
              activeDocIndex,
              status: isFinished ? "ALL_DONE" : scanStatus,
              rowFindingIds: row.findingIds,
              locatedFindingIds,
              revealedIds,
            });
            const showFindingText = Boolean(auditResult) && (unlocked || isFinished);
            const isDone =
              Boolean(auditResult) &&
              (row.docIdx < activeDocIndex ||
                isFinished ||
                (row.docIdx === activeDocIndex && (scanStatus === "DOC_DONE" || unlocked)));
            const isActive = !isDone && row.docIdx === activeDocIndex && isRunning;
            return (
              <ReasoningRowCard
                key={row.docIdx}
                row={row}
                isDone={isDone}
                isActive={isActive}
                showFindingText={showFindingText}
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
