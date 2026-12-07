"use client";

import React from "react";
import { AppIcon } from "@/components/AppIcon";
import { LIVE_AGENT_TOTAL_MS } from "@/components/audit/MarketMrlThresholdBar";
import { LIVE_AGENT_STAGES } from "@/lib/client/directory-upload";
import type { AgentTraceStep } from "@/types/audit";

/** Collapsible 4-agent execution timeline and raw JSON tool input/output inspector. */
export function AgentTraceAccordion({
  steps,
  accordionOpen,
  expandedAgentId,
  onToggleAccordion,
  onToggleAgent,
}: {
  steps: AgentTraceStep[];
  accordionOpen: boolean;
  expandedAgentId: string | null;
  onToggleAccordion: () => void;
  onToggleAgent: (id: string) => void;
}) {
  return (
    <section
      aria-label="Agent activity and tool trace"
      className="bg-surface-elevated border border-outline rounded-lg overflow-hidden"
    >
      <div className="flex">
        <div className="w-1 bg-terracotta shrink-0" aria-hidden="true" />
        <div className="flex-1 flex flex-col">
          <button
            type="button"
            aria-expanded={accordionOpen}
            aria-controls="agent-steps-list"
            onClick={onToggleAccordion}
            className="w-full px-gutter-md py-3.5 flex items-center justify-between gap-gutter-sm text-left hover:bg-surface transition-colors duration-state-change ease-out cursor-pointer"
          >
            <div className="flex items-center gap-gutter-sm min-w-0">
              <span className="w-2.5 h-2.5 rounded-full shrink-0 bg-sage" aria-hidden="true" />
              <span className="font-label text-label-lg text-on-surface truncate">
                4 Agents Completed · Inspect Tool Trace
              </span>
            </div>
            <div className="flex items-center gap-gutter-sm shrink-0">
              <span className="font-mono text-mono-sm px-2.5 py-0.5 rounded-full bg-surface border border-outline text-on-surface tabular-nums">
                {(LIVE_AGENT_TOTAL_MS / 1000).toFixed(1)}s
              </span>
              <AppIcon
                name={accordionOpen ? "expand_more" : "chevron_right"}
                className="w-[18px] h-[18px] text-on-surface-variant"
              />
            </div>
          </button>

          {accordionOpen && (
            <div
              id="agent-steps-list"
              className="px-gutter-md pb-gutter-md pt-gutter-xs border-t border-outline flex flex-col gap-gutter-sm"
            >
              {steps.map((st, idx) => {
                const isExpanded = expandedAgentId === st.id;
                const stageMeta = LIVE_AGENT_STAGES.at(idx);
                return (
                  <div key={st.id} className="flex flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={() => onToggleAgent(st.id)}
                      aria-expanded={isExpanded}
                      className="flex items-start justify-between gap-gutter-sm text-left rounded px-1.5 py-1 hover:bg-surface transition-colors cursor-pointer"
                    >
                      <div className="flex items-start gap-gutter-sm">
                        <AppIcon
                          name={
                            st.status === "failed"
                              ? "error"
                              : st.status === "warning"
                                ? "warning"
                                : "check_circle"
                          }
                          className={`w-4 h-4 mt-0.5 shrink-0 ${
                            st.status === "failed"
                              ? "text-crimson"
                              : st.status === "warning"
                                ? "text-ochre"
                                : "text-sage"
                          }`}
                        />
                        <p className="font-mono text-mono-sm text-on-surface leading-relaxed">
                          <span className="font-semibold">{st.agent}</span>
                          {stageMeta ? (
                            <span className="text-on-surface-variant"> ({stageMeta.durationLabel})</span>
                          ) : null}{" "}
                          — <span className="text-on-surface-variant">{st.detail}</span>
                        </p>
                      </div>
                      <span className="font-mono text-mono-sm text-on-terracotta-soft shrink-0">
                        {isExpanded ? "Hide JSON" : "Inspect JSON"}
                      </span>
                    </button>

                    {isExpanded && (
                      <div className="ml-6 rounded border border-outline bg-surface p-3 font-mono text-mono-sm text-on-surface space-y-2 overflow-x-auto">
                        <div>
                          <span className="text-on-surface-variant font-semibold">
                            Tool Input ({st.toolName}):
                          </span>
                          <pre className="mt-1 whitespace-pre-wrap text-[11px] leading-relaxed">
                            {JSON.stringify(st.toolInput, null, 2)}
                          </pre>
                        </div>
                        <div className="border-t border-outline pt-2">
                          <span className="text-on-sage-soft font-semibold">Tool Output:</span>
                          <pre className="mt-1 whitespace-pre-wrap text-[11px] leading-relaxed">
                            {JSON.stringify(st.toolOutput, null, 2)}
                          </pre>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
