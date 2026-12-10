"use client";

import { AppIcon } from "@/components/AppIcon";
import { useEvidenceFocus } from "@/hooks/useEvidenceFocus";
import { resolveFindingIdForVerdictFinding } from "@/lib/client/evidence-focus-state";
import type { buildQualityManagerBrief } from "@/lib/guidance/qm-guidance";
import type { AuditRunResult } from "@/types/audit";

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

/** Plain-English QM findings list, destination split matrix, and required next steps. */
export function VerdictQmBriefSection({
  qmBrief,
  activeAudit,
  canInspectInSession,
  hasProvenance,
  onFocusFindingEvidence,
}: {
  qmBrief: ReturnType<typeof buildQualityManagerBrief>;
  activeAudit: AuditRunResult;
  canInspectInSession: boolean;
  hasProvenance: boolean;
  onFocusFindingEvidence: (title: string, detail: string) => void;
}) {
  const focusCtx = useEvidenceFocus();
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
            const findingId = resolveFindingIdForVerdictFinding({
              title: finding.title,
              detail: finding.detail,
              audit: activeAudit,
            });
            const isUnlocatable = Boolean(focusCtx?.unlocatableIds.has(findingId));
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
                    <div className="flex flex-wrap items-center gap-2">
                      {canInspectInSession && focusCtx && (
                        <button
                          type="button"
                          data-evidence-trigger="true"
                          disabled={!focusCtx.isInteractive}
                          aria-disabled={!focusCtx.isInteractive ? "true" : undefined}
                          onClick={() => focusCtx.focusEvidence(findingId, { label: finding.title })}
                          aria-label={`Show evidence for ${finding.title}`}
                          className={`font-mono text-[11px] px-2 py-0.5 rounded border min-h-[24px] transition-colors ${
                            focusCtx.isInteractive
                              ? "border-terracotta/50 bg-terracotta-soft text-on-terracotta-soft hover:border-terracotta cursor-pointer"
                              : "border-outline/50 bg-surface-subtle text-on-surface-variant opacity-55 cursor-not-allowed"
                          }`}
                        >
                          Show evidence
                        </button>
                      )}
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
                  </div>
                  {isUnlocatable && (
                    <span className="self-start inline-flex items-center px-1.5 py-0.5 rounded border border-ochre/55 bg-ochre-soft font-mono text-[10px] text-on-ochre-soft">
                      Exact coordinates unavailable — verify directly on PDF
                    </span>
                  )}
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
