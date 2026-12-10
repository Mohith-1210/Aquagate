"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import type { EvidenceFocusRequest } from "@/components/audit/EvidenceConfidenceSection";
import { LiveElapsedClock } from "@/components/audit/LiveElapsedClock";
import {
  LIVE_INSPECTION_TOTAL_MS,
  buildCandidateQueriesForDoc,
  type InspectionDocInput,
} from "@/lib/guidance/doc-highlight-queries";
import type { CandidateQuery, LocatedHighlightBox } from "@/lib/extraction/pdf-text-locator";
import type { AuditRunResult } from "@/types/audit";

const MS_PER_DOCUMENT = LIVE_INSPECTION_TOTAL_MS / 5;

export interface PhaseState {
  activeDocIndex: number;
  subPhase: "reading" | "locating" | "highlighting";
  isFinished: boolean;
}

export const SUBPHASE_LABEL_MAP = new Map<PhaseState["subPhase"], string>([
  ["reading", "Reading PDF"],
  ["locating", "Auto-Scrolling & Locating"],
  ["highlighting", "Highlighting & Checking Rules"],
]);

/** Drives discrete sub-phase checkpoints for Live Inspection replay without per-frame ticks. */
export function useInspectorPhaseTimeline(
  sessionKey: number,
  isRunning: boolean,
  docCount: number
): PhaseState {
  const [phase, setPhase] = useState<PhaseState>({
    activeDocIndex: isRunning ? 0 : docCount - 1,
    subPhase: isRunning ? "reading" : "highlighting",
    isFinished: !isRunning,
  });

  useEffect(() => {
    const timers: number[] = [];
    if (!isRunning) {
      timers.push(
        window.setTimeout(
          () => setPhase({ activeDocIndex: docCount - 1, subPhase: "highlighting", isFinished: true }),
          0
        )
      );
      return () => timers.forEach((t) => window.clearTimeout(t));
    }
    timers.push(
      window.setTimeout(() => setPhase({ activeDocIndex: 0, subPhase: "reading", isFinished: false }), 0)
    );
    for (let idx = 0; idx < docCount; idx++) {
      const baseMs = idx * MS_PER_DOCUMENT;
      if (idx > 0) {
        timers.push(
          window.setTimeout(
            () => setPhase({ activeDocIndex: idx, subPhase: "reading", isFinished: false }),
            Math.round(baseMs)
          )
        );
      }
      timers.push(
        window.setTimeout(
          () => setPhase({ activeDocIndex: idx, subPhase: "locating", isFinished: false }),
          Math.round(baseMs + MS_PER_DOCUMENT * 0.3)
        )
      );
      timers.push(
        window.setTimeout(
          () => setPhase({ activeDocIndex: idx, subPhase: "highlighting", isFinished: false }),
          Math.round(baseMs + MS_PER_DOCUMENT * 0.62)
        )
      );
    }
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [sessionKey, isRunning, docCount]);

  return phase;
}

/** Auto-scrolls the inspection viewport once per located highlight box or fallback container. */
export function useInspectorAutoScroll(params: {
  isRunning: boolean;
  subPhase: PhaseState["subPhase"];
  activeDocIndex: number;
  locatedHighlight: LocatedHighlightBox | null;
  isCurrentPdfReady: boolean;
  viewportRef: RefObject<HTMLDivElement | null>;
  highlightBoxRef: RefObject<HTMLDivElement | null>;
  fallbackFocusRef: RefObject<HTMLDivElement | null>;
}) {
  const {
    isRunning,
    subPhase,
    activeDocIndex,
    locatedHighlight,
    isCurrentPdfReady,
    viewportRef,
    highlightBoxRef,
    fallbackFocusRef,
  } = params;
  const lastScrolledKeyRef = useRef<string | null>(null);
  const lastResetDocIdxRef = useRef<number>(-1);

  useEffect(() => {
    if (lastResetDocIdxRef.current !== activeDocIndex) {
      lastResetDocIdxRef.current = activeDocIndex;
      lastScrolledKeyRef.current = null;
      viewportRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [activeDocIndex, viewportRef]);

  useEffect(() => {
    if (!isRunning || (subPhase !== "locating" && subPhase !== "highlighting")) return;
    const boxKey =
      locatedHighlight && isCurrentPdfReady && highlightBoxRef.current
        ? `${activeDocIndex}:box:${locatedHighlight.pageNumber}:${locatedHighlight.matchedText}`
        : null;
    const target = boxKey ? highlightBoxRef.current : !locatedHighlight ? fallbackFocusRef.current : null;
    const key = boxKey ?? (target ? `${activeDocIndex}:fallback:${subPhase}` : null);
    if (target && key && lastScrolledKeyRef.current !== key) {
      lastScrolledKeyRef.current = key;
      target.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
    }
  }, [
    isRunning,
    subPhase,
    locatedHighlight,
    isCurrentPdfReady,
    activeDocIndex,
    highlightBoxRef,
    fallbackFocusRef,
  ]);
}

/** Reports once per click whether the requested provenance snippet could be located via `pdfjs-dist`. */
export function useInspectFocusReporter(params: {
  inspectFocus: EvidenceFocusRequest | null | undefined;
  extractedPagesReady: boolean;
  located: boolean;
  onInspectFocusResult?: (fieldKey: string, located: boolean) => void;
}) {
  const { inspectFocus, extractedPagesReady, located, onInspectFocusResult } = params;
  const reportedNonceRef = useRef<number>(-1);
  useEffect(() => {
    if (!inspectFocus || !extractedPagesReady || !onInspectFocusResult) return;
    if (reportedNonceRef.current === inspectFocus.nonce) return;
    reportedNonceRef.current = inspectFocus.nonce;
    onInspectFocusResult(inspectFocus.fieldKey, located);
  }, [inspectFocus, extractedPagesReady, located, onInspectFocusResult]);
}

export function buildFocusQueries(focus: EvidenceFocusRequest | null | undefined): CandidateQuery[] | null {
  if (!focus) return null;
  const list: CandidateQuery[] = [{ term: focus.searchTerm, tagLabel: focus.label, tone: "terracotta" }];
  if (focus.fallbackTerm) {
    list.push({ term: focus.fallbackTerm, tagLabel: focus.label, tone: "terracotta" });
  }
  return list;
}

export function computeInspectorFocusModel(
  docs: InspectionDocInput[],
  timeline: PhaseState,
  inspectFocus: EvidenceFocusRequest | null | undefined
) {
  let focusDocIndex = -1;
  if (inspectFocus) {
    const bySlot = docs.findIndex((d) => Number(d.slotIndex) === inspectFocus.docSlot);
    focusDocIndex =
      bySlot >= 0 ? bySlot : Math.min(Math.max(1, docs.length) - 1, Math.max(0, inspectFocus.docSlot - 1));
  }
  const activeDocIndex = focusDocIndex >= 0 ? focusDocIndex : timeline.activeDocIndex;
  const subPhase: PhaseState["subPhase"] = inspectFocus ? "highlighting" : timeline.subPhase;
  const isFinished = Boolean(inspectFocus) || timeline.isFinished;
  const activeDoc = docs.at(activeDocIndex) ?? docs[0];
  return { activeDocIndex, subPhase, isFinished, activeDoc };
}

export function computeLaserTopPct(subPhase: PhaseState["subPhase"], highlightTopPct?: number): number {
  const targetTop = highlightTopPct ?? 46;
  return subPhase === "reading"
    ? Math.round(Math.min(48, Math.max(24, targetTop * 0.65)))
    : Math.round(targetTop);
}

export function computeFallbackTag(
  activeDoc: InspectionDocInput | undefined,
  auditResult: AuditRunResult | null,
  locatedHighlight: LocatedHighlightBox | null
) {
  if (!activeDoc || !auditResult || locatedHighlight) return null;
  const first = buildCandidateQueriesForDoc(activeDoc.slotKey, auditResult)[0];
  return first ? { label: first.tagLabel, tone: first.tone } : null;
}

function resolveViewportBadge(
  isImageFile: boolean,
  renderingPage: boolean,
  highlightBox: LocatedHighlightBox | null
): string {
  if (isImageFile) return "Full-Res Scan";
  if (renderingPage) return "Rendering High-DPI PDF…";
  return highlightBox ? "PDF Coords Locked" : "PDF High-DPI Canvas";
}

function resolvePageBadge(highlightBox: LocatedHighlightBox | null): string | null {
  if (!highlightBox || highlightBox.numPages <= 1) return null;
  return `Page ${highlightBox.pageNumber}/${highlightBox.numPages}`;
}

export function resolveInspectorDisplayMeta(opts: {
  activeDoc: InspectionDocInput | undefined;
  subPhase: PhaseState["subPhase"];
  inspectFocus: EvidenceFocusRequest | null | undefined;
  highlightBox: LocatedHighlightBox | null;
  isImageFile: boolean;
  renderingPage: boolean;
}) {
  const activeFile = opts.activeDoc?.file ?? null;
  return {
    activeFile,
    activeSlotKey: opts.activeDoc?.slotKey ?? null,
    slotIdxLabel: opts.activeDoc?.slotIndex ?? "01",
    subPhaseLabel: SUBPHASE_LABEL_MAP.get(opts.subPhase) ?? "Inspecting",
    pageBadge: resolvePageBadge(opts.highlightBox),
    viewportBadge: resolveViewportBadge(opts.isImageFile, opts.renderingPage, opts.highlightBox),
    closeLabel: opts.inspectFocus ? "Close Document View" : undefined,
    focusPage: opts.inspectFocus?.page ?? null,
    fileLabel: activeFile?.name ?? "Loading document…",
  };
}

/** Header bar inside LiveDocumentInspector showing active slot, sub-phase, and replay clock. */
export function InspectorHeaderBar({
  isRunning,
  slotIdxLabel,
  subPhaseLabel,
  sessionKey,
  onCloseReplay,
  closeLabel,
}: {
  isRunning: boolean;
  slotIdxLabel: string;
  subPhaseLabel: string;
  sessionKey: number;
  onCloseReplay?: () => void;
  closeLabel?: string;
}) {
  return (
    <div className="px-4 sm:px-6 py-3 bg-espresso text-on-espresso flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2.5 min-w-0">
        <span
          className={`w-2.5 h-2.5 rounded-full shrink-0 ${isRunning ? "bg-terracotta animate-pulse" : "bg-sage"}`}
          aria-hidden="true"
        />
        <span className="font-label text-label-lg truncate">Live Agent PDF Inspection Theater</span>
        <span className="font-mono text-[11px] px-2.5 py-0.5 rounded-full bg-espresso-hover text-espresso-muted tabular-nums">
          DOC {slotIdxLabel} / 05 · {subPhaseLabel}
        </span>
      </div>
      <div className="flex items-center gap-3 shrink-0">
        <LiveElapsedClock
          sessionKey={sessionKey}
          isRunning={isRunning}
          totalMs={LIVE_INSPECTION_TOTAL_MS}
          className="font-mono text-mono-sm px-2.5 py-0.5 rounded-full bg-espresso-hover text-on-espresso tabular-nums"
        />
        {onCloseReplay && !isRunning && (
          <button
            type="button"
            onClick={onCloseReplay}
            className="px-3 py-1 rounded-full bg-terracotta text-on-terracotta font-label text-label-sm hover:opacity-90 cursor-pointer"
          >
            {closeLabel ?? "Collapse Replay"}
          </button>
        )}
      </div>
    </div>
  );
}

/** Five-slot progress strip below the viewport canvas inside LiveDocumentInspector. */
export function InspectorSlotChips({
  docs,
  activeDocIndex,
  isFinished,
  hasAudit,
}: {
  docs: InspectionDocInput[];
  activeDocIndex: number;
  isFinished: boolean;
  hasAudit: boolean;
}) {
  return (
    <div className="grid grid-cols-5 gap-2 shrink-0">
      {docs.map((d, idx) => {
        const isCurrent = idx === activeDocIndex;
        const visited = (idx < activeDocIndex || isFinished) && hasAudit;
        const toneClass = isCurrent
          ? "bg-terracotta-soft border-terracotta text-on-terracotta-soft font-semibold"
          : visited
            ? "bg-sage-soft border-sage/60 text-on-sage-soft"
            : "bg-surface-elevated border-outline text-on-surface-variant";
        return (
          <div
            key={d.slotKey}
            className={`px-2 py-1.5 rounded text-center font-mono text-[10px] border transition-colors ${toneClass}`}
          >
            {d.slotIndex} · {d.slotTitle.split(" ")[0]}
          </div>
        );
      })}
    </div>
  );
}
