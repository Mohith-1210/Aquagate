"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  buildUploadedAdditions,
  classifyFilesBatches,
  submitDossierAuditRequest,
} from "@/lib/client/audit-client";
import { isSupportedAuditFile, type UploadedDocumentItem } from "@/lib/client/directory-upload";
import { getAuditRunById, saveAuditRunToHistory } from "@/lib/client/history-storage";
import {
  WORKSPACE_GREETINGS,
  DOCS_GUIDE_DISMISSED_KEY,
  allMandatorySlotsCovered,
  applyManualDocReassignment,
  computeNextGreetingIdx,
  groupUploadedDocsBySlot,
  persistDocsGuideDismissed,
  resolveAuditFdaContext,
  rotateStoredGreetingIdx,
} from "@/lib/client/workspace-helpers";
import { MANDATORY_DOCS, MANDATORY_DOC_KEYS } from "@/lib/extraction/doc-taxonomy";
import { LIVE_INSPECTION_TOTAL_MS, type InspectionDocInput } from "@/lib/guidance/doc-highlight-queries";
import { buildQualityManagerBrief } from "@/lib/guidance/qm-guidance";
import type { AuditRunResult, ClassifiedDocType, IncompleteDossierResponse } from "@/types/audit";

/**
 * Manages uploaded files, 1-to-1 classification, inline dossier completeness validation,
 * 4-agent audit execution, inspection replay session keys, and history persistence.
 */
export function useAuditWorkspace() {
  const searchParams = useSearchParams();
  const reportIdParam = searchParams.get("reportId");
  const resetParam = searchParams.get("reset");

  const [mode, setMode] = useState<"compose" | "active">("compose");
  const [greetingIdx, setGreetingIdx] = useState(0);
  const [uploadedDocs, setUploadedDocs] = useState<UploadedDocumentItem[]>([]);
  const [submittedFiles, setSubmittedFiles] = useState<string[] | null>(null);
  const [isClassifying, setIsClassifying] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [incompleteNotice, setIncompleteNotice] = useState<IncompleteDossierResponse | null>(null);
  const [previewDoc, setPreviewDoc] = useState<UploadedDocumentItem | null>(null);
  const [docsGuideOpen, setDocsGuideOpen] = useState(false);

  const [activeAudit, setActiveAudit] = useState<AuditRunResult | null>(null);
  const [liveAuditDraft, setLiveAuditDraft] = useState<AuditRunResult | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isReplaying, setIsReplaying] = useState(false);
  const [inspectionSessionKey, setInspectionSessionKey] = useState(0);
  const [accordionOpen, setAccordionOpen] = useState(true);
  const [expandedAgentId, setExpandedAgentId] = useState<string | null>(null);
  const [fdaContextOpen, setFdaContextOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [boundAuditId, setBoundAuditId] = useState<string | null>(null);

  const replayTimerRef = useRef<number | null>(null);
  const scanDoneResolverRef = useRef<(() => void) | null>(null);
  const scanSafetyTimerRef = useRef<number | null>(null);
  const runIdRef = useRef(0);
  const uploadEpochRef = useRef(0);
  const pendingUploadOwnersRef = useRef<Set<number>>(new Set());
  const nextUploadOwnerIdRef = useRef(0);

  const clearReplayTimer = useCallback(() => {
    if (replayTimerRef.current !== null) {
      window.clearTimeout(replayTimerRef.current);
      replayTimerRef.current = null;
    }
    if (scanSafetyTimerRef.current !== null) {
      window.clearTimeout(scanSafetyTimerRef.current);
      scanSafetyTimerRef.current = null;
    }
    const pendingResolve = scanDoneResolverRef.current;
    scanDoneResolverRef.current = null;
    pendingResolve?.();
  }, []);

  useEffect(() => clearReplayTimer, [clearReplayTimer]);

  const previewObjectUrl = useMemo(() => {
    if (!previewDoc || typeof URL === "undefined") return null;
    return URL.createObjectURL(previewDoc.file);
  }, [previewDoc]);

  useEffect(() => {
    if (!previewObjectUrl) return;
    return () => URL.revokeObjectURL(previewObjectUrl);
  }, [previewObjectUrl]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setGreetingIdx(rotateStoredGreetingIdx());
      try {
        if (window.localStorage.getItem(DOCS_GUIDE_DISMISSED_KEY) !== "true" && !reportIdParam) {
          setDocsGuideOpen(true);
        }
      } catch {
        // Ignore storage restrictions
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [reportIdParam]);

  const syncSavedReportFromQuery = useCallback(
    (saved: AuditRunResult) => {
      runIdRef.current += 1;
      uploadEpochRef.current += 1;
      pendingUploadOwnersRef.current.clear();
      clearReplayTimer();
      setIsClassifying(false);
      setActiveAudit(saved);
      setLiveAuditDraft(saved);
      setSubmittedFiles(null);
      setBoundAuditId(null);
      setUploadedDocs([]);
      setPreviewDoc(null);
      setIsReplaying(false);
      setIsLoading(false);
      setAccordionOpen(true);
      setExpandedAgentId(null);
      setFdaContextOpen(false);
      setIncompleteNotice(null);
      setMode("active");
    },
    [clearReplayTimer]
  );

  const resetWorkspaceState = useCallback(() => {
    runIdRef.current += 1;
    uploadEpochRef.current += 1;
    pendingUploadOwnersRef.current.clear();
    clearReplayTimer();
    setIsClassifying(false);
    setMode("compose");
    setActiveAudit(null);
    setLiveAuditDraft(null);
    setSubmittedFiles(null);
    setBoundAuditId(null);
    setIsReplaying(false);
    setUploadedDocs([]);
    setIncompleteNotice(null);
    setPreviewDoc(null);
    setErrorMsg(null);
  }, [clearReplayTimer]);

  const handleResetToComposer = useCallback(() => {
    resetWorkspaceState();
    setGreetingIdx(computeNextGreetingIdx);
  }, [resetWorkspaceState]);

  useEffect(() => {
    if (!reportIdParam && resetParam !== "1") return;
    const timer = window.setTimeout(() => {
      if (reportIdParam) {
        const saved = getAuditRunById(reportIdParam);
        if (saved) {
          syncSavedReportFromQuery(saved);
          return;
        }
      }
      if (resetParam === "1") resetWorkspaceState();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [reportIdParam, resetParam, syncSavedReportFromQuery, resetWorkspaceState]);

  const appendClassifiedFiles = useCallback(
    async (input: FileList | File[] | Promise<File[]>, ownerEpoch: number) => {
      const resolvedInput = input instanceof Promise ? await input : input;
      if (uploadEpochRef.current !== ownerEpoch) return;
      const files = (Array.isArray(resolvedInput) ? resolvedInput : Array.from(resolvedInput)).filter(
        isSupportedAuditFile
      );
      if (files.length === 0) {
        setErrorMsg("No supported .pdf, .png, .jpg, or .jpeg files found in selection.");
        return;
      }

      const batchResults = await classifyFilesBatches(files, () => uploadEpochRef.current !== ownerEpoch);
      if (!batchResults || uploadEpochRef.current !== ownerEpoch) return;

      setUploadedDocs((prev) => {
        const next = [...prev, ...buildUploadedAdditions(files, batchResults, prev)];
        if (allMandatorySlotsCovered(next)) setIncompleteNotice(null);
        return next;
      });
    },
    []
  );

  const handleUploadFiles = useCallback(
    async (input: FileList | File[] | Promise<File[]> | null) => {
      if (!input) return;
      const ownerId = ++nextUploadOwnerIdRef.current;
      const ownerEpoch = uploadEpochRef.current;
      pendingUploadOwnersRef.current.add(ownerId);
      setIsClassifying(true);
      setErrorMsg(null);

      try {
        await appendClassifiedFiles(input, ownerEpoch);
      } catch (err) {
        if (uploadEpochRef.current === ownerEpoch) {
          setErrorMsg(err instanceof Error ? err.message : "Failed to classify uploaded files");
        }
      } finally {
        pendingUploadOwnersRef.current.delete(ownerId);
        if (uploadEpochRef.current === ownerEpoch && pendingUploadOwnersRef.current.size === 0) {
          setIsClassifying(false);
        }
      }
    },
    [appendClassifiedFiles]
  );

  const handleRemoveDoc = useCallback((id: string) => {
    setUploadedDocs((prev) => prev.filter((d) => d.id !== id));
    setIncompleteNotice(null);
  }, []);

  const handleReassignDocType = useCallback((id: string, nextDocType: ClassifiedDocType) => {
    setUploadedDocs((prev) => {
      const next = applyManualDocReassignment(prev, id, nextDocType);
      if (allMandatorySlotsCovered(next)) setIncompleteNotice(null);
      return next;
    });
  }, []);

  const docBySlot = useMemo(() => groupUploadedDocsBySlot(uploadedDocs), [uploadedDocs]);

  const unrecognizedDocs = useMemo(
    () => uploadedDocs.filter((d) => d.docType === "unrecognized"),
    [uploadedDocs]
  );
  const presentDocKeys = useMemo(
    () => MANDATORY_DOC_KEYS.filter((key) => (docBySlot.get(key)?.length ?? 0) > 0),
    [docBySlot]
  );
  const missingDocKeys = useMemo(
    () => MANDATORY_DOC_KEYS.filter((key) => (docBySlot.get(key)?.length ?? 0) === 0),
    [docBySlot]
  );
  const duplicateEphtCount = uploadedDocs.filter(
    (d) => d.docType === "mpeda_epht" || d.rawSlotCandidate === "mpeda_epht"
  ).length;
  const hasDuplicateEpht = duplicateEphtCount > 1;

  const executeRealAudit = useCallback(
    async (docsToSubmit: UploadedDocumentItem[]) => {
      clearReplayTimer();
      const thisRunId = ++runIdRef.current;
      setErrorMsg(null);
      setIncompleteNotice(null);
      setMode("active");
      setActiveAudit(null);
      setLiveAuditDraft(null);
      setSubmittedFiles(docsToSubmit.map((d) => d.name));
      setIsReplaying(false);
      setIsLoading(true);
      setInspectionSessionKey((k) => k + 1);
      setAccordionOpen(true);
      setExpandedAgentId(null);
      setFdaContextOpen(false);

      try {
        const apiPromise = submitDossierAuditRequest(docsToSubmit).then((outcome) => {
          if (outcome.kind === "complete" && runIdRef.current === thisRunId) {
            setLiveAuditDraft(outcome.result);
          }
          return outcome;
        });

        const scanDonePromise = new Promise<void>((resolve) => {
          scanDoneResolverRef.current = resolve;
          scanSafetyTimerRef.current = window.setTimeout(() => {
            scanDoneResolverRef.current = null;
            resolve();
          }, LIVE_INSPECTION_TOTAL_MS * 2);
        });

        const [apiOutcome] = await Promise.all([apiPromise, scanDonePromise]);
        if (runIdRef.current !== thisRunId) return;

        if (apiOutcome.kind === "incomplete") {
          setIsLoading(false);
          setMode("compose");
          setIncompleteNotice(apiOutcome.incomplete);
          return;
        }
        setLiveAuditDraft(apiOutcome.result);
        setActiveAudit(apiOutcome.result);
        setBoundAuditId(apiOutcome.result.id);
        setIsLoading(false);
        saveAuditRunToHistory(apiOutcome.result);
      } catch (err) {
        if (runIdRef.current !== thisRunId) return;
        setIsLoading(false);
        setMode("compose");
        setErrorMsg(err instanceof Error ? err.message : "Failed to run audit");
      }
    },
    [clearReplayTimer]
  );

  const handleReplayInspection = useCallback(() => {
    if (!activeAudit || boundAuditId !== activeAudit.id || uploadedDocs.length === 0) return;
    clearReplayTimer();
    const thisRunId = ++runIdRef.current;
    setLiveAuditDraft(activeAudit);
    setIsReplaying(true);
    setInspectionSessionKey((k) => k + 1);
    replayTimerRef.current = window.setTimeout(() => {
      if (runIdRef.current === thisRunId) setIsReplaying(false);
    }, LIVE_INSPECTION_TOTAL_MS * 2);
  }, [activeAudit, boundAuditId, uploadedDocs.length, clearReplayTimer]);

  const handleInspectionScanComplete = useCallback(() => {
    if (scanSafetyTimerRef.current !== null) {
      window.clearTimeout(scanSafetyTimerRef.current);
      scanSafetyTimerRef.current = null;
    }
    const resolve = scanDoneResolverRef.current;
    scanDoneResolverRef.current = null;
    resolve?.();
    if (isReplaying) {
      clearReplayTimer();
      setIsReplaying(false);
    }
  }, [isReplaying, clearReplayTimer]);

  const inspectionDocs: InspectionDocInput[] = useMemo(() => {
    return MANDATORY_DOCS.map((spec) => {
      const slotItem = docBySlot.get(spec.key)?.[0];
      return slotItem
        ? { slotKey: spec.key, slotIndex: spec.num, slotTitle: spec.shortLabel, file: slotItem.file }
        : null;
    }).filter((item): item is InspectionDocInput => Boolean(item));
  }, [docBySlot]);

  const handleRunAuditClick = useCallback(() => {
    if (uploadedDocs.length === 0 || isClassifying) return;
    if (hasDuplicateEpht) {
      setErrorMsg(
        `Only 1 authoritative MPEDA e-PHT Lab Report (Doc 04) is permitted per lot (${duplicateEphtCount} attached). Remove ${duplicateEphtCount - 1} extra Doc 04 file before running the audit.`
      );
      return;
    }
    if (missingDocKeys.length > 0) {
      setIncompleteNotice({
        incompleteDossier: true,
        message:
          "Incomplete Pre-Harvest Dossier — Uploaded record(s) alone are insufficient to verify export eligibility.",
        presentDocs: presentDocKeys,
        missingDocs: missingDocKeys,
      });
      return;
    }
    void executeRealAudit(uploadedDocs.filter((d) => d.docType !== "unrecognized"));
  }, [
    uploadedDocs,
    isClassifying,
    hasDuplicateEpht,
    duplicateEphtCount,
    missingDocKeys,
    presentDocKeys,
    executeRealAudit,
  ]);

  const handleDismissGuideForever = useCallback(() => {
    persistDocsGuideDismissed();
    setDocsGuideOpen(false);
  }, []);

  const stopReplay = useCallback(() => {
    clearReplayTimer();
    setIsReplaying(false);
  }, [clearReplayTimer]);

  const fdaContext = resolveAuditFdaContext(activeAudit);
  const qmBrief = useMemo(() => (activeAudit ? buildQualityManagerBrief(activeAudit) : null), [activeAudit]);

  return {
    mode,
    greeting: WORKSPACE_GREETINGS.at(greetingIdx) ?? WORKSPACE_GREETINGS[0],
    uploadedDocs,
    submittedFiles,
    isClassifying,
    isDragging,
    setIsDragging,
    incompleteNotice,
    previewDoc,
    setPreviewDoc,
    previewObjectUrl,
    docsGuideOpen,
    setDocsGuideOpen,
    activeAudit,
    liveAuditDraft,
    isLoading,
    isReplaying,
    inspectionSessionKey,
    accordionOpen,
    setAccordionOpen,
    expandedAgentId,
    setExpandedAgentId,
    fdaContextOpen,
    setFdaContextOpen,
    errorMsg,
    boundAuditId,
    docBySlot,
    unrecognizedDocs,
    presentDocKeys,
    missingDocKeys,
    duplicateEphtCount,
    hasDuplicateEpht,
    canClickRunAudit: uploadedDocs.length > 0 && !isClassifying && !hasDuplicateEpht,
    inspectionDocs,
    fdaContext,
    qmBrief,
    handleResetToComposer,
    handleUploadFiles,
    handleRemoveDoc,
    handleReassignDocType,
    handleRunAuditClick,
    handleReplayInspection,
    handleInspectionScanComplete,
    handleDismissGuideForever,
    stopReplay,
  };
}
