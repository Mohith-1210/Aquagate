"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { LIVE_INSPECTION_TOTAL_MS, type InspectionDocInput } from "@/components/LiveDocumentInspector";
import fdaFallback from "@/data/fda-refusals-fallback.json";
import { isSupportedAuditFile, type UploadedDocumentItem } from "@/lib/directory-upload";
import { MANDATORY_DOCS, MANDATORY_DOC_KEYS, assignOptimalOneToOneSlots } from "@/lib/doc_taxonomy";
import { getAuditRunById, saveAuditRunToHistory } from "@/lib/history_storage";
import { buildQualityManagerBrief } from "@/lib/qm-guidance";
import type {
  AuditRunResult,
  ClassifiedDocType,
  ClassifyFileResult,
  FdaRefusalsContext,
  IncompleteDossierResponse,
  MandatoryDocKey,
} from "@/types/audit";

const GREETINGS = [
  "Ready to clear the next shipment?",
  "Which pond lot are we verifying today?",
  "Drop pre-harvest records to verify compliance.",
];

const DOCS_GUIDE_DISMISSED_KEY = "aquagate_docs_guide_dismissed_v1";
const GREETING_STORAGE_KEY = "aquagate_greeting_idx_v1";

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
  const runIdRef = useRef(0);
  const uploadEpochRef = useRef(0);
  const pendingUploadOwnersRef = useRef<Set<number>>(new Set());
  const nextUploadOwnerIdRef = useRef(0);

  const clearReplayTimer = useCallback(() => {
    if (replayTimerRef.current !== null) {
      window.clearTimeout(replayTimerRef.current);
      replayTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearReplayTimer(), [clearReplayTimer]);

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
      try {
        const stored = window.sessionStorage.getItem(GREETING_STORAGE_KEY);
        const nextIdx = stored === null ? 0 : (Number(stored) + 1) % GREETINGS.length;
        window.sessionStorage.setItem(GREETING_STORAGE_KEY, String(nextIdx));
        setGreetingIdx(nextIdx);
      } catch {
        setGreetingIdx(0);
      }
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

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (reportIdParam) {
        const saved = getAuditRunById(reportIdParam);
        if (saved) {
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
          return;
        }
      }
      if (resetParam === "1") {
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
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [reportIdParam, resetParam, clearReplayTimer]);

  const handleResetToComposer = useCallback(() => {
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
    setGreetingIdx((prev) => {
      const next = (prev + 1) % GREETINGS.length;
      try {
        window.sessionStorage.setItem(GREETING_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, [clearReplayTimer]);

  const handleUploadFiles = useCallback(async (input: FileList | File[] | Promise<File[]> | null) => {
    if (!input) return;
    const ownerId = ++nextUploadOwnerIdRef.current;
    const ownerEpoch = uploadEpochRef.current;
    pendingUploadOwnersRef.current.add(ownerId);
    setIsClassifying(true);
    setErrorMsg(null);

    try {
      const resolvedInput = input instanceof Promise ? await input : input;
      if (uploadEpochRef.current !== ownerEpoch) return;
      const files = (Array.isArray(resolvedInput) ? resolvedInput : Array.from(resolvedInput)).filter(isSupportedAuditFile);
      if (files.length === 0) {
        setErrorMsg("No supported .pdf, .png, .jpg, or .jpeg files found in selection.");
        return;
      }

      const batchResults: ClassifyFileResult[] = [];
      for (let start = 0; start < files.length; start += 5) {
        const chunk = files.slice(start, start + 5);
        const fd = new FormData();
        chunk.forEach((f) => fd.append("files", f));
        const res = await fetch("/api/classify", { method: "POST", body: fd });
        if (uploadEpochRef.current !== ownerEpoch) return;
        const data = (await res.json()) as { results?: ClassifyFileResult[]; error?: string };
        if (!res.ok || !data.results) throw new Error(data.error || "Document classification failed");
        batchResults.push(...data.results);
      }

      if (uploadEpochRef.current !== ownerEpoch) return;
      setUploadedDocs((prev) => {
        const occupied = new Set<MandatoryDocKey>(
          prev.map((d) => d.docType).filter((k): k is MandatoryDocKey => k !== "unrecognized")
        );
        const assignedBatch = assignOptimalOneToOneSlots(batchResults, occupied);
        const additions: UploadedDocumentItem[] = files.map((file, idx) => {
          const preSlotDocType = batchResults.at(idx)?.docType ?? "unrecognized";
          const cls = assignedBatch.at(idx) ?? {
            fileName: file.name,
            docType: "unrecognized",
            confidence: "low",
            reason: "Unrecognized document — please upload one of the 5 required pre-harvest records.",
            method: "content-keyword-fallback",
          };
          return {
            id: `doc-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
            file,
            name: file.name,
            kind: file.type.startsWith("image/") || /\.(png|jpe?g)$/i.test(file.name) ? "image" : "pdf",
            docType: cls.docType,
            rawSlotCandidate: preSlotDocType,
            confidence: cls.confidence,
            classificationReason: cls.reason,
            classificationMethod: cls.method,
          };
        });
        const next = [...prev, ...additions];
        const covered = new Set(next.map((d) => d.docType).filter((k): k is MandatoryDocKey => k !== "unrecognized"));
        if (MANDATORY_DOC_KEYS.every((k) => covered.has(k))) setIncompleteNotice(null);
        return next;
      });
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
  }, []);

  const handleRemoveDoc = useCallback((id: string) => {
    setUploadedDocs((prev) => prev.filter((d) => d.id !== id));
    setIncompleteNotice(null);
  }, []);

  const handleReassignDocType = useCallback((id: string, nextDocType: ClassifiedDocType) => {
    setUploadedDocs((prev) => {
      const next = prev.map((d) =>
        d.id === id
          ? {
              ...d,
              docType: nextDocType,
              rawSlotCandidate: nextDocType,
              confidence: "high" as const,
              classificationReason:
                nextDocType === "unrecognized"
                  ? "Marked unrecognized by Quality Manager"
                  : "Re-assigned manually by Quality Manager",
            }
          : d
      );
      const covered = new Set(next.map((d) => d.docType).filter((k): k is MandatoryDocKey => k !== "unrecognized"));
      if (MANDATORY_DOC_KEYS.every((k) => covered.has(k))) setIncompleteNotice(null);
      return next;
    });
  }, []);

  const docBySlot = useMemo(() => {
    const map = new Map<MandatoryDocKey, UploadedDocumentItem[]>();
    for (const key of MANDATORY_DOC_KEYS) map.set(key, []);
    for (const item of uploadedDocs) {
      if (item.docType !== "unrecognized") map.get(item.docType)?.push(item);
    }
    return map;
  }, [uploadedDocs]);

  const unrecognizedDocs = useMemo(() => uploadedDocs.filter((d) => d.docType === "unrecognized"), [uploadedDocs]);
  const presentDocKeys = useMemo(() => MANDATORY_DOC_KEYS.filter((key) => (docBySlot.get(key)?.length ?? 0) > 0), [docBySlot]);
  const missingDocKeys = useMemo(() => MANDATORY_DOC_KEYS.filter((key) => (docBySlot.get(key)?.length ?? 0) === 0), [docBySlot]);
  const duplicateEphtCount = uploadedDocs.filter((d) => d.docType === "mpeda_epht" || d.rawSlotCandidate === "mpeda_epht").length;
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
        const fd = new FormData();
        const slotOrder: string[] = [];
        const manifest: Record<string, string> = {};
        docsToSubmit.forEach((d) => {
          fd.append("files", d.file);
          slotOrder.push(d.docType);
          manifest[d.name] = d.docType;
        });
        fd.append("slotOrder", JSON.stringify(slotOrder));
        fd.append("slotManifest", JSON.stringify(manifest));

        const apiPromise = fetch("/api/audit", { method: "POST", body: fd }).then(async (res) => {
          const payload = (await res.json()) as AuditRunResult | (IncompleteDossierResponse & { error?: string }) | { error: string };
          if (res.status === 422 && "incompleteDossier" in payload && payload.incompleteDossier) {
            return { incomplete: payload as IncompleteDossierResponse };
          }
          if (!res.ok || "error" in payload) {
            throw new Error(("error" in payload && payload.error) || "Audit failed");
          }
          const result = payload as AuditRunResult;
          if (runIdRef.current === thisRunId) setLiveAuditDraft(result);
          return { result };
        });

        const pacingPromise = new Promise<void>((resolve) => {
          window.setTimeout(resolve, LIVE_INSPECTION_TOTAL_MS);
        });

        const [apiOutcome] = await Promise.all([apiPromise, pacingPromise]);
        if (runIdRef.current !== thisRunId) return;

        if ("incomplete" in apiOutcome && apiOutcome.incomplete) {
          setIsLoading(false);
          setMode("compose");
          setIncompleteNotice(apiOutcome.incomplete);
          return;
        }
        if ("result" in apiOutcome && apiOutcome.result) {
          setLiveAuditDraft(apiOutcome.result);
          setActiveAudit(apiOutcome.result);
          setBoundAuditId(apiOutcome.result.id);
          setIsLoading(false);
          saveAuditRunToHistory(apiOutcome.result);
        }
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
    }, LIVE_INSPECTION_TOTAL_MS);
  }, [activeAudit, boundAuditId, uploadedDocs.length, clearReplayTimer]);

  const inspectionDocs: InspectionDocInput[] = useMemo(() => {
    return MANDATORY_DOCS.map((spec) => {
      const slotItem = docBySlot.get(spec.key)?.[0];
      return slotItem ? { slotKey: spec.key, slotIndex: spec.num, slotTitle: spec.shortLabel, file: slotItem.file } : null;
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
        message: "Incomplete Pre-Harvest Dossier — Uploaded record(s) alone are insufficient to verify export eligibility.",
        presentDocs: presentDocKeys,
        missingDocs: missingDocKeys,
      });
      return;
    }
    void executeRealAudit(uploadedDocs.filter((d) => d.docType !== "unrecognized"));
  }, [uploadedDocs, isClassifying, hasDuplicateEpht, duplicateEphtCount, missingDocKeys, presentDocKeys, executeRealAudit]);

  const handleDismissGuideForever = useCallback(() => {
    try {
      window.localStorage.setItem(DOCS_GUIDE_DISMISSED_KEY, "true");
    } catch {
      // Ignore storage failures
    }
    setDocsGuideOpen(false);
  }, []);

  const stopReplay = useCallback(() => {
    clearReplayTimer();
    setIsReplaying(false);
  }, [clearReplayTimer]);

  const fdaContext: FdaRefusalsContext = activeAudit?.fdaContext ?? {
    source: "local-fallback-cache",
    sourceLabel: `FDA Refusals Cache (${fdaFallback.cachedAt})`,
    checkedAt: activeAudit?.timestamp ?? fdaFallback.cachedAt,
    activeAlerts: fdaFallback.activeAlerts.map((a) => a.importAlert),
    recentRefusals: fdaFallback.recentRefusals,
  };

  const qmBrief = useMemo(() => (activeAudit ? buildQualityManagerBrief(activeAudit) : null), [activeAudit]);

  return {
    mode,
    greeting: GREETINGS.at(greetingIdx) ?? GREETINGS[0],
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
    handleDismissGuideForever,
    stopReplay,
  };
}
