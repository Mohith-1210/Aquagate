"use client";

import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from "react";
import {
  parseDocSlotFromFindingId,
  resolveFocusAgainstRegistry,
  type DocumentEvidenceRegistryEntry,
  type EvidenceFocusTarget,
} from "@/lib/client/evidence-focus-state";
import type { LocatedEvidenceBox } from "@/lib/client/pdf-evidence-resolver";

const PULSE_DURATION_MS = 1250;

/** Public focus context API consumed by feed rows, verdict findings, provenance table, and inspector. */
export interface EvidenceFocusContextValue {
  isInteractive: boolean;
  activeFocus: EvidenceFocusTarget | null;
  pulsingFindingId: string | null;
  unlocatableIds: ReadonlySet<string>;
  announcement: string;
  focusEvidence: (
    findingId: string,
    opts?: { docSlot?: 1 | 2 | 3 | 4 | 5; page?: number | null; label?: string }
  ) => void;
  clearFocus: () => void;
  reportDocumentResolution: (params: {
    docSlot: 1 | 2 | 3 | 4 | 5;
    hasTextLayer: boolean;
    boxes: ReadonlyArray<LocatedEvidenceBox>;
    unmatchedIds: ReadonlyArray<string>;
  }) => void;
  registerScrollViewport: (el: HTMLDivElement | null) => void;
  registerInspectorContainer: (el: HTMLDivElement | null) => void;
}

const EvidenceFocusContext = createContext<EvidenceFocusContextValue | null>(null);

function mergeUnlocatableIds(prev: Set<string>, additions: ReadonlyArray<string>): Set<string> {
  let next: Set<string> | null = null;
  for (const id of additions) {
    if (!prev.has(id)) {
      if (!next) next = new Set(prev);
      next.add(id);
    }
  }
  return next ?? prev;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function scrollBoxOneThirdDown(viewportEl: HTMLDivElement | null, boxTop: number): void {
  if (!viewportEl) return;
  const targetTop = Math.max(0, boxTop - viewportEl.clientHeight / 3);
  viewportEl.scrollTo({ top: targetTop, behavior: prefersReducedMotion() ? "auto" : "smooth" });
}

function buildInitialFocusTarget(params: {
  findingId: string;
  docSlot: 1 | 2 | 3 | 4 | 5;
  nonce: number;
  opts?: { page?: number | null; label?: string };
}): EvidenceFocusTarget {
  return {
    findingId: params.findingId,
    docSlot: params.docSlot,
    page: params.opts?.page ?? null,
    label: params.opts?.label ?? params.findingId,
    nonce: params.nonce,
  };
}

function scheduleInspectorScroll(
  scrollTimerRef: MutableRefObject<number | null>,
  inspectorContainerElRef: MutableRefObject<HTMLDivElement | null>
): void {
  if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current);
  scrollTimerRef.current = window.setTimeout(() => {
    inspectorContainerElRef.current?.scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      block: "start",
    });
  }, 40);
}

function useEvidenceFocusController({
  isInteractive,
  sessionKey,
}: {
  isInteractive: boolean;
  sessionKey: number;
}): { contextValue: EvidenceFocusContextValue; announcement: string } {
  const [activeFocus, setActiveFocus] = useState<EvidenceFocusTarget | null>(null);
  const [pulsingFindingId, setPulsingFindingId] = useState<string | null>(null);
  const [unlocatableIds, setUnlocatableIds] = useState<Set<string>>(() => new Set());
  const [announcement, setAnnouncement] = useState("");

  const nonceRef = useRef(0);
  const lastResolvedNonceRef = useRef(-1);
  const displayedDocSlotRef = useRef<1 | 2 | 3 | 4 | 5 | null>(null);
  const activeFocusRef = useRef<EvidenceFocusTarget | null>(null);
  const registryRef = useRef<Map<number, DocumentEvidenceRegistryEntry>>(new Map());
  const pulseTimerRef = useRef<number | null>(null);
  const scrollTimerRef = useRef<number | null>(null);
  const viewportElRef = useRef<HTMLDivElement | null>(null);
  const inspectorContainerElRef = useRef<HTMLDivElement | null>(null);

  const clearPulseTimer = useCallback(() => {
    if (pulseTimerRef.current !== null) {
      window.clearTimeout(pulseTimerRef.current);
      pulseTimerRef.current = null;
    }
  }, []);

  const clearScrollTimer = useCallback(() => {
    if (scrollTimerRef.current !== null) {
      window.clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = null;
    }
  }, []);

  const clearPulse = useCallback(() => {
    clearPulseTimer();
    setPulsingFindingId(null);
  }, [clearPulseTimer]);

  const clearFocus = useCallback(() => {
    nonceRef.current += 1;
    lastResolvedNonceRef.current = -1;
    activeFocusRef.current = null;
    clearPulse();
    setActiveFocus(null);
  }, [clearPulse]);

  useEffect(() => {
    registryRef.current.clear();
    displayedDocSlotRef.current = null;
    lastResolvedNonceRef.current = -1;
    const tid = window.setTimeout(() => {
      nonceRef.current += 1;
      activeFocusRef.current = null;
      clearPulseTimer();
      setActiveFocus(null);
      setPulsingFindingId(null);
      setUnlocatableIds(new Set());
      setAnnouncement("");
    }, 0);
    return () => window.clearTimeout(tid);
  }, [sessionKey, clearPulseTimer]);

  useEffect(() => {
    return () => {
      clearPulseTimer();
      clearScrollTimer();
    };
  }, [clearPulseTimer, clearScrollTimer]);

  useEffect(() => {
    if (!pulsingFindingId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") clearPulse();
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-evidence-trigger="true"]')) return;
      clearPulse();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [pulsingFindingId, clearPulse]);

  const triggerLocatedHighlight = useCallback(
    (findingId: string, boxTop: number, msg: string) => {
      clearPulseTimer();
      setPulsingFindingId(findingId);
      setAnnouncement(msg);
      scrollBoxOneThirdDown(viewportElRef.current, boxTop);
      pulseTimerRef.current = window.setTimeout(() => {
        setPulsingFindingId((curr) => (curr === findingId ? null : curr));
      }, PULSE_DURATION_MS);
    },
    [clearPulseTimer]
  );

  const markUnlocatable = useCallback(
    (findingId: string, msg: string) => {
      clearPulse();
      setUnlocatableIds((prev) => {
        if (prev.has(findingId)) return prev;
        const next = new Set(prev);
        next.add(findingId);
        return next;
      });
      setAnnouncement(msg);
    },
    [clearPulse]
  );

  const focusEvidence = useCallback(
    (findingId: string, opts?: { docSlot?: 1 | 2 | 3 | 4 | 5; page?: number | null; label?: string }) => {
      if (!isInteractive) return;
      const docSlot = opts?.docSlot ?? parseDocSlotFromFindingId(findingId);
      const nonce = ++nonceRef.current;
      const initialTarget = buildInitialFocusTarget({ findingId, docSlot, nonce, opts });
      const outcome = resolveFocusAgainstRegistry({
        target: initialTarget,
        entry: registryRef.current.get(docSlot),
        activeNonce: nonce,
      });

      const resolvedTarget: EvidenceFocusTarget =
        outcome && outcome.kind !== "pending" ? { ...initialTarget, page: outcome.page } : initialTarget;
      activeFocusRef.current = resolvedTarget;
      setActiveFocus(resolvedTarget);
      scheduleInspectorScroll(scrollTimerRef, inspectorContainerElRef);

      if (displayedDocSlotRef.current !== docSlot || !outcome || outcome.kind === "pending") return;
      lastResolvedNonceRef.current = nonce;
      if (outcome.kind === "located") {
        triggerLocatedHighlight(findingId, outcome.boxTop, outcome.announcement);
      } else {
        markUnlocatable(findingId, outcome.announcement);
      }
    },
    [isInteractive, triggerLocatedHighlight, markUnlocatable]
  );

  const reportDocumentResolution = useCallback(
    (params: {
      docSlot: 1 | 2 | 3 | 4 | 5;
      hasTextLayer: boolean;
      boxes: ReadonlyArray<LocatedEvidenceBox>;
      unmatchedIds: ReadonlyArray<string>;
    }) => {
      const boxesByFindingId = new Map(params.boxes.map((b) => [b.findingId, b]));
      const unmatchedSet = new Set(params.unmatchedIds);
      const entry: DocumentEvidenceRegistryEntry = {
        docSlot: params.docSlot,
        hasTextLayer: params.hasTextLayer,
        boxesByFindingId,
        unmatchedIds: unmatchedSet,
      };
      registryRef.current.set(params.docSlot, entry);
      displayedDocSlotRef.current = params.docSlot;

      if (params.unmatchedIds.length > 0) {
        setUnlocatableIds((prev) => mergeUnlocatableIds(prev, params.unmatchedIds));
      }

      const target = activeFocusRef.current;
      if (!target || target.docSlot !== params.docSlot) return;
      if (lastResolvedNonceRef.current === target.nonce) return;
      const outcome = resolveFocusAgainstRegistry({ target, entry, activeNonce: target.nonce });
      if (!outcome || outcome.kind === "pending") return;
      lastResolvedNonceRef.current = target.nonce;

      if (outcome.page !== target.page) {
        const updated = { ...target, page: outcome.page };
        activeFocusRef.current = updated;
        setActiveFocus(updated);
      }

      if (outcome.kind === "located") {
        triggerLocatedHighlight(target.findingId, outcome.boxTop, outcome.announcement);
      } else {
        markUnlocatable(target.findingId, outcome.announcement);
      }
    },
    [triggerLocatedHighlight, markUnlocatable]
  );

  const registerScrollViewport = useCallback((el: HTMLDivElement | null) => {
    viewportElRef.current = el;
  }, []);

  const registerInspectorContainer = useCallback((el: HTMLDivElement | null) => {
    inspectorContainerElRef.current = el;
  }, []);

  const contextValue = useMemo<EvidenceFocusContextValue>(
    () => ({
      isInteractive,
      activeFocus,
      pulsingFindingId,
      unlocatableIds,
      announcement,
      focusEvidence,
      clearFocus,
      reportDocumentResolution,
      registerScrollViewport,
      registerInspectorContainer,
    }),
    [
      isInteractive,
      activeFocus,
      pulsingFindingId,
      unlocatableIds,
      announcement,
      focusEvidence,
      clearFocus,
      reportDocumentResolution,
      registerScrollViewport,
      registerInspectorContainer,
    ]
  );

  return { contextValue, announcement };
}

/** Provides click-to-evidence focus coordination across the audit workspace without deep prop drilling. */
export function EvidenceFocusProvider({
  children,
  isInteractive,
  sessionKey,
}: {
  children: ReactNode;
  isInteractive: boolean;
  sessionKey: number;
}) {
  const { contextValue, announcement } = useEvidenceFocusController({ isInteractive, sessionKey });

  return createElement(
    EvidenceFocusContext.Provider,
    { value: contextValue },
    children,
    createElement(
      "p",
      {
        className: "sr-only",
        "aria-live": "polite",
        "data-testid": "evidence-focus-announcer",
      },
      announcement
    )
  );
}

/** Reads the workspace click-to-evidence focus context safely (returning null outside provider). */
export function useEvidenceFocus(): EvidenceFocusContextValue | null {
  return useContext(EvidenceFocusContext);
}
