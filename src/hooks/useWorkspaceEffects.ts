"use client";

import { useEffect, useMemo, type MutableRefObject } from "react";
import { getAuditRunById } from "@/lib/client/history-storage";
import type { UploadedDocumentItem } from "@/lib/client/directory-upload";
import type { AuditRunResult, IncompleteDossierResponse } from "@/types/audit";

const GREETINGS_COUNT = 3;
export const DOCS_GUIDE_DISMISSED_KEY = "aquagate_docs_guide_dismissed_v1";
export const GREETING_STORAGE_KEY = "aquagate_greeting_idx_v1";

interface WorkspaceEffectsParams {
  reportIdParam: string | null;
  resetParam: string | null;
  previewDoc: UploadedDocumentItem | null;
  runIdRef: MutableRefObject<number>;
  uploadEpochRef: MutableRefObject<number>;
  pendingUploadOwnersRef: MutableRefObject<Set<number>>;
  clearReplayTimer: () => void;
  setGreetingIdx: (idx: number) => void;
  setDocsGuideOpen: (open: boolean) => void;
  setIsClassifying: (val: boolean) => void;
  setActiveAudit: (val: AuditRunResult | null) => void;
  setLiveAuditDraft: (val: AuditRunResult | null) => void;
  setSubmittedFiles: (val: string[] | null) => void;
  setBoundAuditId: (val: string | null) => void;
  setUploadedDocs: (val: UploadedDocumentItem[]) => void;
  setPreviewDoc: (val: UploadedDocumentItem | null) => void;
  setIsReplaying: (val: boolean) => void;
  setIsLoading: (val: boolean) => void;
  setAccordionOpen: (val: boolean) => void;
  setExpandedAgentId: (val: string | null) => void;
  setFdaContextOpen: (val: boolean) => void;
  setIncompleteNotice: (val: IncompleteDossierResponse | null) => void;
  setErrorMsg: (val: string | null) => void;
  setMode: (mode: "compose" | "active") => void;
}

function hydrateSavedAuditView(p: WorkspaceEffectsParams, saved: AuditRunResult): void {
  p.runIdRef.current += 1;
  p.uploadEpochRef.current += 1;
  p.pendingUploadOwnersRef.current.clear();
  p.clearReplayTimer();
  p.setIsClassifying(false);
  p.setActiveAudit(saved);
  p.setLiveAuditDraft(saved);
  p.setSubmittedFiles(null);
  p.setBoundAuditId(null);
  p.setUploadedDocs([]);
  p.setPreviewDoc(null);
  p.setIsReplaying(false);
  p.setIsLoading(false);
  p.setAccordionOpen(true);
  p.setExpandedAgentId(null);
  p.setFdaContextOpen(false);
  p.setIncompleteNotice(null);
  p.setMode("active");
}

function resetWorkspaceFromQuery(p: WorkspaceEffectsParams): void {
  p.runIdRef.current += 1;
  p.uploadEpochRef.current += 1;
  p.pendingUploadOwnersRef.current.clear();
  p.clearReplayTimer();
  p.setIsClassifying(false);
  p.setMode("compose");
  p.setActiveAudit(null);
  p.setLiveAuditDraft(null);
  p.setSubmittedFiles(null);
  p.setBoundAuditId(null);
  p.setIsReplaying(false);
  p.setUploadedDocs([]);
  p.setIncompleteNotice(null);
  p.setPreviewDoc(null);
  p.setErrorMsg(null);
}

/** Coordinates URL query restoration, blob preview revocation, and initial greeting/guide storage effects. */
export function useWorkspaceEffects(p: WorkspaceEffectsParams) {
  useEffect(() => () => p.clearReplayTimer(), [p]);

  const previewObjectUrl = useMemo(() => {
    if (!p.previewDoc || typeof URL === "undefined") return null;
    return URL.createObjectURL(p.previewDoc.file);
  }, [p.previewDoc]);

  useEffect(() => {
    if (!previewObjectUrl) return;
    return () => URL.revokeObjectURL(previewObjectUrl);
  }, [previewObjectUrl]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const stored = window.sessionStorage.getItem(GREETING_STORAGE_KEY);
        const nextIdx = stored === null ? 0 : (Number(stored) + 1) % GREETINGS_COUNT;
        window.sessionStorage.setItem(GREETING_STORAGE_KEY, String(nextIdx));
        p.setGreetingIdx(nextIdx);
      } catch {
        p.setGreetingIdx(0);
      }
      try {
        if (window.localStorage.getItem(DOCS_GUIDE_DISMISSED_KEY) !== "true" && !p.reportIdParam) {
          p.setDocsGuideOpen(true);
        }
      } catch {
        // Ignore storage restrictions
      }
    }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally triggers when route reportId changes
  }, [p.reportIdParam]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (p.reportIdParam) {
        const saved = getAuditRunById(p.reportIdParam);
        if (saved) {
          hydrateSavedAuditView(p, saved);
          return;
        }
      }
      if (p.resetParam === "1") resetWorkspaceFromQuery(p);
    }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- syncs workspace whenever navigation params change
  }, [p.reportIdParam, p.resetParam]);

  return previewObjectUrl;
}
