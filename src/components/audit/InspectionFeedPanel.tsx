"use client";

import React from "react";
import { AppIcon } from "@/components/AppIcon";
import { InspectionRuleComparator } from "@/components/audit/InspectionRuleComparator";
import { LiveElapsedClock } from "@/components/audit/LiveElapsedClock";
import type { DocReasoningRow } from "@/lib/guidance/doc-reasoning-rows";
import type { AuditRunResult } from "@/types/audit";

/** Accessible right-panel live agent reasoning feed + 4-rule comparator with isolated timer display. */
export function InspectionFeedPanel({
  reasoningSteps,
  auditResult,
  activeDocIndex,
  subPhase,
  sessionKey,
  totalMs,
  isRunning,
  isFinished,
}: {
  reasoningSteps: DocReasoningRow[];
  auditResult: AuditRunResult | null;
  activeDocIndex: number;
  subPhase: "reading" | "locating" | "highlighting";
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
        ? `${activeStep.header}: ${subPhase}.`
        : "Inspecting uploaded dossier.";

  return (
    <div className="flex flex-col min-h-0 justify-between gap-3 bg-surface-elevated p-4 overflow-y-auto">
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
            const isDone = Boolean(auditResult) && (row.docIdx < activeDocIndex || isFinished);
            const isActive = !isDone && row.docIdx === activeDocIndex && isRunning;
            const isQueued = !isDone && !isActive;

            return (
              <div
                key={row.docIdx}
                className={`rounded-md border px-3 py-2.5 flex items-start gap-2.5 transition-all duration-200 ${
                  isActive
                    ? "border-terracotta/70 bg-surface shadow-2xs"
                    : isDone
                      ? "border-outline bg-surface/65"
                      : "border-outline/45 bg-surface/40"
                }`}
              >
                {isActive ? (
                  <AppIcon
                    name="progress_activity"
                    className="w-4 h-4 text-terracotta mt-0.5 shrink-0 animate-spin"
                  />
                ) : isDone ? (
                  <AppIcon
                    name={
                      row.statusTone === "crimson"
                        ? "error"
                        : row.statusTone === "ochre"
                          ? "warning"
                          : "check_circle"
                    }
                    className={`w-4 h-4 mt-0.5 shrink-0 ${
                      row.statusTone === "crimson"
                        ? "text-crimson"
                        : row.statusTone === "ochre"
                          ? "text-ochre"
                          : "text-sage"
                    }`}
                  />
                ) : (
                  <AppIcon
                    name="radio_button_unchecked"
                    className="w-4 h-4 text-on-surface-variant mt-0.5 shrink-0"
                  />
                )}

                <div className="flex-1 min-w-0 flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10.5px] font-semibold text-on-surface truncate">
                      {row.header}
                    </span>
                    {isActive ? (
                      <LiveElapsedClock
                        sessionKey={sessionKey}
                        isRunning={isRunning}
                        totalMs={totalMs}
                        className="font-mono text-[10px] text-on-surface-variant tabular-nums shrink-0"
                      />
                    ) : (
                      <span className="font-mono text-[10px] text-on-surface-variant tabular-nums shrink-0">
                        {isDone
                          ? row.statusTone === "crimson"
                            ? "FLAG"
                            : row.statusTone === "ochre"
                              ? "DELAY"
                              : "VERIFIED"
                          : "Queued"}
                      </span>
                    )}
                  </div>

                  {!isQueued ? (
                    <>
                      <p className="font-mono text-[11px] leading-snug text-on-surface break-words">
                        {row.extracted}
                      </p>
                      <p
                        className={`font-mono text-[10.5px] leading-snug break-words ${
                          isDone
                            ? row.statusTone === "crimson"
                              ? "text-on-crimson-soft font-semibold"
                              : row.statusTone === "ochre"
                                ? "text-on-ochre-soft font-semibold"
                                : "text-on-sage-soft"
                            : "text-on-surface-variant"
                        }`}
                      >
                        {row.comparison}
                      </p>
                    </>
                  ) : (
                    <p className="font-mono text-[10.5px] text-on-surface-variant">
                      Awaiting inspection sequence…
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <InspectionRuleComparator
        auditResult={auditResult}
        activeDocIndex={activeDocIndex}
        subPhase={subPhase}
        isFinished={isFinished}
      />
    </div>
  );
}
