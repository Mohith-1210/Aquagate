"use client";

import { useEffect, useRef, type RefObject } from "react";
import type { EvidenceFocusRequest } from "@/components/audit/EvidenceConfidenceSection";
import { LiveElapsedClock } from "@/components/audit/LiveElapsedClock";
import type { LocatedEvidenceBox } from "@/lib/client/pdf-evidence-resolver";
import type { DocumentScanStatus } from "@/lib/client/scan-reveal";
import { LIVE_INSPECTION_TOTAL_MS, type InspectionDocInput } from "@/lib/guidance/doc-highlight-queries";

/** Formats honest status text describing the current canvas/text-layer scan progress. */
export function resolveScanStatusLabel(params: {
  status: DocumentScanStatus;
  currentPage: number;
  totalPages: number;
  boxCount: number;
}): string {
  const { status, currentPage, totalPages, boxCount } = params;
  switch (status) {
    case "IDLE":
    case "LOADING":
      return "Loading PDF page & text layer";
    case "SCANNING":
      return `Scanning page ${currentPage} of ${totalPages}`;
    case "PAGE_DONE":
      return `Scanned page ${currentPage} of ${totalPages}`;
    case "DOC_DONE":
      return `Matched ${boxCount} extracted value(s) to text layer`;
    case "ALL_DONE":
      return "Matching extracted values complete";
  }
}

/** Auto-scrolls the active viewport smoothly on doc switch or when new evidence boxes reveal. */
export function useInspectorAutoScroll(params: {
  isRunning: boolean;
  activeDocIndex: number;
  latestRevealedId: string | null;
  viewportRef: RefObject<HTMLDivElement | null>;
  boxElementRefs: RefObject<Map<string, HTMLDivElement>>;
}) {
  const { isRunning, activeDocIndex, latestRevealedId, viewportRef, boxElementRefs } = params;
  const lastResetDocIdxRef = useRef<number>(-1);
  const lastScrolledIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (lastResetDocIdxRef.current !== activeDocIndex) {
      lastResetDocIdxRef.current = activeDocIndex;
      lastScrolledIdRef.current = null;
      viewportRef.current?.scrollTo({ top: 0, behavior: "auto" });
    }
  }, [activeDocIndex, viewportRef]);

  useEffect(() => {
    if (!isRunning || !latestRevealedId) return;
    if (lastScrolledIdRef.current === latestRevealedId) return;
    const target = boxElementRefs.current?.get(latestRevealedId);
    if (!target) return;
    lastScrolledIdRef.current = latestRevealedId;
    target.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
  }, [isRunning, latestRevealedId, boxElementRefs]);
}

/** Reports once per click whether the requested provenance snippet could be located via `pdfjs-dist`. */
export function useInspectFocusReporter(params: {
  inspectFocus: EvidenceFocusRequest | null | undefined;
  isPageReady: boolean;
  boxes: ReadonlyArray<LocatedEvidenceBox>;
  onInspectFocusResult?: (fieldKey: string, located: boolean) => void;
}) {
  const { inspectFocus, isPageReady, boxes, onInspectFocusResult } = params;
  const reportedNonceRef = useRef<number>(-1);
  useEffect(() => {
    if (!inspectFocus || !isPageReady || !onInspectFocusResult) return;
    if (reportedNonceRef.current === inspectFocus.nonce) return;
    reportedNonceRef.current = inspectFocus.nonce;
    const matched = boxes.some(
      (b) =>
        b.findingId === inspectFocus.fieldKey ||
        b.label.toLowerCase().includes(inspectFocus.searchTerm.toLowerCase()) ||
        b.value.toLowerCase().includes(inspectFocus.searchTerm.toLowerCase())
    );
    onInspectFocusResult(inspectFocus.fieldKey, matched);
  }, [inspectFocus, isPageReady, boxes, onInspectFocusResult]);
}

/** Resolves focused document override index when navigating directly from Verdict findings. */
export function resolveFocusDocIndex(
  docs: InspectionDocInput[],
  inspectFocus: EvidenceFocusRequest | null | undefined
): number | null {
  if (!inspectFocus) return null;
  const bySlot = docs.findIndex((d) => Number(d.slotIndex) === inspectFocus.docSlot);
  if (bySlot >= 0) return bySlot;
  return Math.min(Math.max(1, docs.length) - 1, Math.max(0, inspectFocus.docSlot - 1));
}

/** Resolves pane display title and MIME image flag for the currently inspected file. */
export function resolveInspectorDisplayMeta(activeDoc: InspectionDocInput | undefined) {
  const isImageFile = Boolean(activeDoc && activeDoc.file.type.startsWith("image/"));
  const displayName = activeDoc ? activeDoc.file.name : "Document";
  const slotIdxLabel = activeDoc ? activeDoc.slotIndex : "01";
  return { isImageFile, displayName, slotIdxLabel };
}

/** Header bar inside LiveDocumentInspector showing active slot, scan status, and elapsed clock. */
export function InspectorHeaderBar({
  slotIdxLabel,
  statusLabel,
  sessionKey,
  isRunning,
  closeLabel,
  onCloseReplay,
}: {
  slotIdxLabel: string;
  statusLabel: string;
  sessionKey: number;
  isRunning: boolean;
  closeLabel?: string;
  onCloseReplay?: () => void;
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
          DOC {slotIdxLabel} / 05 · {statusLabel}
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
