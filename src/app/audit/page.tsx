"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import { AppShell } from "@/components/AppShell";
import {
  LIVE_INSPECTION_TOTAL_MS,
  LiveDocumentInspector,
  type InspectionDocInput,
} from "@/components/LiveDocumentInspector";
import {
  MANDATORY_DOCS,
  MANDATORY_DOC_KEYS,
  assignOptimalOneToOneSlots,
} from "@/lib/doc_taxonomy";
import fdaFallback from "@/rules/fda_refusals_fallback.json";
import { getAuditRunById, saveAuditRunToHistory } from "@/lib/history_storage";
import { buildQualityManagerBrief, formatTonnageMt } from "@/lib/qm-guidance";
import { downloadAuditPdfReport } from "@/lib/report-pdf";
import type {
  AuditRunResult,
  ClassifiedDocType,
  ClassifyFileResult,
  FdaRefusalsContext,
  IncompleteDossierResponse,
  MandatoryDocKey,
  MarketThresholdBarData,
  MarketVerdictCard,
} from "@/types/audit";

const GREETINGS = [
  "Ready to clear the next shipment?",
  "Which pond lot are we verifying today?",
  "Drop pre-harvest records to verify compliance.",
];

const DOCS_GUIDE_DISMISSED_KEY = "aquagate_docs_guide_dismissed_v1";
const GREETING_STORAGE_KEY = "aquagate_greeting_idx_v1";

const CATEGORY_OVERRIDE_OPTIONS: { key: MandatoryDocKey; label: string }[] = [
  { key: "caa_farm_id", label: "CAA Farm ID" },
  { key: "hatchery_cert", label: "Hatchery Seed" },
  { key: "input_log", label: "Input Log" },
  { key: "mpeda_epht", label: "MPEDA e-PHT" },
  { key: "harvest_slip", label: "Harvest Slip" },
];

const LIVE_AGENT_STAGES = [
  {
    id: "agent-1",
    agent: "Agent 1 — Multimodal Document Extractor",
    durationLabel: "~3.6s",
  },
  {
    id: "agent-2",
    agent: "Agent 2 — Deterministic MRL & Ban Rule-Checker",
    durationLabel: "~3.2s",
  },
  {
    id: "agent-3",
    agent: "Agent 3 — Cross-Document Integrity & Multi-Market Router",
    durationLabel: "~2.4s",
  },
  {
    id: "agent-4",
    agent: "Agent 4 — Report & Audit Trail Builder",
    durationLabel: "~1.8s",
  },
] as const;

const TOTAL_PIPELINE_MS = LIVE_INSPECTION_TOTAL_MS;

function isSupportedAuditFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  if (lower.startsWith(".") || lower === "thumbs.db") return false;
  return (
    file.type === "application/pdf" ||
    file.type === "image/png" ||
    file.type === "image/jpeg" ||
    file.type === "image/jpg" ||
    /\.(pdf|png|jpe?g)$/i.test(lower)
  );
}

async function readAllDirectoryEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  const entries: FileSystemEntry[] = [];
  while (true) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) break;
    entries.push(...batch);
  }
  return entries;
}

async function collectFilesFromEntry(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) {
    const fileEntry = entry as FileSystemFileEntry;
    const file = await new Promise<File>((resolve, reject) => {
      fileEntry.file(resolve, reject);
    });
    return isSupportedAuditFile(file) ? [file] : [];
  }
  if (entry.isDirectory) {
    const dirEntry = entry as FileSystemDirectoryEntry;
    const children = await readAllDirectoryEntries(dirEntry.createReader());
    const nested = await Promise.all(children.map(collectFilesFromEntry));
    return nested.flat();
  }
  return [];
}

async function extractFilesFromDataTransfer(dataTransfer: DataTransfer): Promise<File[]> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries = items
    .map((item) => item.webkitGetAsEntry?.())
    .filter((entry): entry is FileSystemEntry => Boolean(entry));

  if (entries.length > 0) {
    const collected = await Promise.all(entries.map(collectFilesFromEntry));
    return collected.flat();
  }
  return Array.from(dataTransfer.files ?? []).filter(isSupportedAuditFile);
}

interface UploadedDocumentItem {
  id: string;
  file: File;
  name: string;
  kind: "pdf" | "image";
  docType: ClassifiedDocType;
  rawSlotCandidate: ClassifiedDocType;
  confidence: "high" | "medium" | "low";
  classificationReason: string;
  classificationMethod: "gemini-2.5-flash" | "content-keyword-fallback";
}

function deriveFallbackThresholdBar(m: MarketVerdictCard): MarketThresholdBarData {
  if (m.thresholdBar) return m.thresholdBar;
  const numFrom = (s: string) => {
    const match = s.match(/([0-9]+(?:\.[0-9]+)?)/);
    return match ? Number(match[1]) : 0;
  };
  const measuredValue = numFrom(m.measured);
  const limitValue =
    m.limit.toLowerCase().includes("zero") || m.limit.toLowerCase().includes("not")
      ? 0
      : numFrom(m.limit);
  return {
    analyte: m.measured.includes("e-PHT") ? "e-PHT Validity" : "Residue Screen",
    measuredValue,
    limitValue,
    unit: m.measured.includes("e-PHT") ? "days" : "µg/kg",
    isZeroTolerance: limitValue === 0 && m.status === "Fail",
  };
}

function MarketMrlThresholdBar({ market }: { market: MarketVerdictCard }) {
  const bar = deriveFallbackThresholdBar(market);
  if (bar.unavailable) {
    const isConflict = bar.unit === "conflict";
    return (
      <div className="flex flex-col gap-1 pt-1.5 border-t border-outline">
        <div className="flex items-center justify-between gap-1 font-mono text-[10px] text-on-crimson-soft">
          <span className="truncate">{bar.analyte}</span>
          <span className="shrink-0">{isConflict ? "Panel incomplete" : "Unverified"}</span>
        </div>
        <div className="font-mono text-[10px] text-on-surface-variant leading-snug">
          {isConflict
            ? "Missing core analyte reading — gauge omitted"
            : market.reason || "e-PHT age window unverified — threshold gauge omitted"}
        </div>
      </div>
    );
  }

  const isZeroTol = bar.isZeroTolerance && bar.limitValue === 0;
  const scaleMax = isZeroTol
    ? Math.max(bar.measuredValue * 1.35, 0.3)
    : Math.max(bar.limitValue * 1.5, bar.measuredValue * 1.25, 0.3);

  const measuredPct =
    bar.measuredValue <= 0
      ? 0
      : Math.min(100, Math.max(6, (bar.measuredValue / scaleMax) * 100));

  const limitPct = isZeroTol
    ? 5
    : Math.min(92, Math.max(8, (bar.limitValue / scaleMax) * 100));

  const fillColor =
    market.tone === "crimson"
      ? "bg-crimson"
      : market.tone === "ochre"
        ? "bg-ochre"
        : "bg-sage";

  const markerColor = market.status === "Pass" ? "bg-espresso/75" : "bg-crimson";

  const limitLabel = isZeroTol
    ? "0.00"
    : bar.unit === "days" || bar.unit === "conflict"
      ? `${bar.limitValue}${bar.unit === "days" ? "d" : ""}`
      : bar.limitValue < 1
        ? bar.limitValue.toFixed(2)
        : bar.limitValue.toFixed(1);

  return (
    <div className="flex flex-col gap-1.5 pt-1.5 border-t border-outline">
      <div className="flex items-center justify-between gap-1 font-mono text-[10px] text-on-surface-variant">
        <span className="truncate">{bar.analyte}</span>
        <span className="shrink-0 tabular-nums">
          {bar.unit === "days"
            ? `${bar.measuredValue}d / ${limitLabel}`
            : bar.unit === "conflict"
              ? "Mismatch"
              : `${bar.measuredValue.toFixed(bar.measuredValue < 10 ? 2 : 1)} / ${limitLabel}`}
        </span>
      </div>
      <div
        className="relative h-2.5 w-full rounded-full bg-surface-subtle border border-outline/80 overflow-visible"
        role="img"
        aria-label={`${market.name} ${bar.analyte}: measured ${bar.measuredValue} ${bar.unit} against limit ${limitLabel} ${bar.unit}`}
      >
        <div
          className={`absolute -top-0.5 -bottom-0.5 w-[2px] z-20 ${markerColor}`}
          style={{ left: `${limitPct}%` }}
          title={`Legal limit: ${limitLabel} ${bar.unit}`}
        />
        <div
          className={`h-full rounded-full transition-all duration-300 ${fillColor}`}
          style={{ width: `${measuredPct}%` }}
        />
      </div>
      <div className="flex items-center justify-between font-mono text-[10px] text-on-surface-variant">
        <span>0</span>
        <span
          className={
            market.status === "Pass" ? "text-on-surface-variant" : "text-on-crimson-soft font-semibold"
          }
        >
          {isZeroTol ? "Zero Tol. Marker" : `Limit ${limitLabel} ${bar.unit}`}
        </span>
      </div>
    </div>
  );
}

function AuditWorkspaceInner() {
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
  const [elapsedMs, setElapsedMs] = useState(0);
  const [accordionOpen, setAccordionOpen] = useState(true);
  const [expandedAgentId, setExpandedAgentId] = useState<string | null>(null);
  const [fdaContextOpen, setFdaContextOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const intervalRef = useRef<number | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const runIdRef = useRef(0);
  const uploadEpochRef = useRef(0);
  const pendingUploadOwnersRef = useRef<Set<number>>(new Set());
  const nextUploadOwnerIdRef = useRef(0);
  const [boundAuditId, setBoundAuditId] = useState<string | null>(null);

  const stopTimer = useCallback(() => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => stopTimer();
  }, [stopTimer]);

  const previewObjectUrl = useMemo(() => {
    if (!previewDoc || typeof URL === "undefined") return null;
    return URL.createObjectURL(previewDoc.file);
  }, [previewDoc]);

  useEffect(() => {
    if (!previewObjectUrl) return;
    return () => {
      URL.revokeObjectURL(previewObjectUrl);
    };
  }, [previewObjectUrl]);

  // Pick ONE calm greeting once per mount & check first-visit docs guide onboarding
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
        const dismissed = window.localStorage.getItem(DOCS_GUIDE_DISMISSED_KEY);
        if (dismissed !== "true" && !reportIdParam) {
          setDocsGuideOpen(true);
        }
      } catch {
        // Ignore storage errors
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [reportIdParam]);

  // Sync URL params (?reportId=... or ?reset=1)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (reportIdParam) {
        const saved = getAuditRunById(reportIdParam);
        if (saved) {
          runIdRef.current += 1;
          uploadEpochRef.current += 1;
          pendingUploadOwnersRef.current.clear();
          setIsClassifying(false);
          stopTimer();
          setActiveAudit(saved);
          setLiveAuditDraft(saved);
          setSubmittedFiles(null);
          setBoundAuditId(null);
          setUploadedDocs([]);
          setPreviewDoc(null);
          setIsReplaying(false);
          setElapsedMs(TOTAL_PIPELINE_MS);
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
        setIsClassifying(false);
        stopTimer();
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
  }, [reportIdParam, resetParam, stopTimer]);

  const handleResetToComposer = () => {
    runIdRef.current += 1;
    uploadEpochRef.current += 1;
    pendingUploadOwnersRef.current.clear();
    setIsClassifying(false);
    stopTimer();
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
        // Ignore
      }
      return next;
    });
  };

  const handleUploadFiles = async (
    input: FileList | File[] | Promise<File[]> | null
  ) => {
    if (!input) return;

    const ownerId = ++nextUploadOwnerIdRef.current;
    const ownerEpoch = uploadEpochRef.current;
    pendingUploadOwnersRef.current.add(ownerId);
    setIsClassifying(true);
    setErrorMsg(null);

    try {
      const resolvedInput = input instanceof Promise ? await input : input;
      if (uploadEpochRef.current !== ownerEpoch) return;

      const rawArray = Array.isArray(resolvedInput) ? resolvedInput : Array.from(resolvedInput);
      const files = rawArray.filter(isSupportedAuditFile);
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
        if (!res.ok || !data.results) {
          throw new Error(data.error || "Document classification failed");
        }
        batchResults.push(...data.results);
      }

      if (uploadEpochRef.current !== ownerEpoch) return;

      setUploadedDocs((prev) => {
        const occupied = new Set<MandatoryDocKey>(
          prev.map((d) => d.docType).filter((k): k is MandatoryDocKey => k !== "unrecognized")
        );
        const assignedBatch = assignOptimalOneToOneSlots(batchResults, occupied);

        const additions: UploadedDocumentItem[] = files.map((file, idx) => {
          const preSlotDocType = batchResults[idx]?.docType ?? "unrecognized";
          const cls = assignedBatch[idx] ?? {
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
        const covered = new Set(
          next.map((d) => d.docType).filter((k): k is MandatoryDocKey => k !== "unrecognized")
        );
        if (MANDATORY_DOC_KEYS.every((k) => covered.has(k))) {
          setIncompleteNotice(null);
        }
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
  };

  const handleRemoveDoc = (id: string) => {
    setUploadedDocs((prev) => prev.filter((d) => d.id !== id));
    setIncompleteNotice(null);
  };

  const handleReassignDocType = (id: string, nextDocType: ClassifiedDocType) => {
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
      const covered = new Set(
        next.map((d) => d.docType).filter((k): k is MandatoryDocKey => k !== "unrecognized")
      );
      if (MANDATORY_DOC_KEYS.every((k) => covered.has(k))) {
        setIncompleteNotice(null);
      }
      return next;
    });
  };

  const docBySlot = useMemo(() => {
    const map = new Map<MandatoryDocKey, UploadedDocumentItem[]>();
    for (const key of MANDATORY_DOC_KEYS) {
      map.set(key, []);
    }
    for (const item of uploadedDocs) {
      if (item.docType !== "unrecognized") {
        map.get(item.docType)?.push(item);
      }
    }
    return map;
  }, [uploadedDocs]);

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
      stopTimer();
      const thisRunId = ++runIdRef.current;

      setErrorMsg(null);
      setIncompleteNotice(null);
      setMode("active");
      setActiveAudit(null);
      setLiveAuditDraft(null);
      setSubmittedFiles(docsToSubmit.map((d) => d.name));
      setIsReplaying(false);
      setIsLoading(true);
      setElapsedMs(0);
      setAccordionOpen(true);
      setExpandedAgentId(null);
      setFdaContextOpen(false);

      const startedAt = performance.now();
      intervalRef.current = window.setInterval(() => {
        if (runIdRef.current !== thisRunId) return;
        const delta = Math.min(performance.now() - startedAt, TOTAL_PIPELINE_MS);
        setElapsedMs(delta);
      }, 60);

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
          const payload = (await res.json()) as
            | AuditRunResult
            | (IncompleteDossierResponse & { error?: string })
            | { error: string };
          if (res.status === 422 && "incompleteDossier" in payload && payload.incompleteDossier) {
            return { incomplete: payload as IncompleteDossierResponse };
          }
          if (!res.ok || "error" in payload) {
            throw new Error(("error" in payload && payload.error) || "Audit failed");
          }
          const result = payload as AuditRunResult;
          if (runIdRef.current === thisRunId) {
            setLiveAuditDraft(result);
          }
          return { result };
        });

        const pacingPromise = new Promise<void>((resolve) => {
          window.setTimeout(resolve, TOTAL_PIPELINE_MS);
        });

        const [apiOutcome] = await Promise.all([apiPromise, pacingPromise]);
        if (runIdRef.current !== thisRunId) return;

        stopTimer();
        if ("incomplete" in apiOutcome && apiOutcome.incomplete) {
          setIsLoading(false);
          setMode("compose");
          setIncompleteNotice(apiOutcome.incomplete);
          return;
        }

        if ("result" in apiOutcome && apiOutcome.result) {
          setElapsedMs(TOTAL_PIPELINE_MS);
          setLiveAuditDraft(apiOutcome.result);
          setActiveAudit(apiOutcome.result);
          setBoundAuditId(apiOutcome.result.id);
          setIsLoading(false);
          saveAuditRunToHistory(apiOutcome.result);
        }
      } catch (err) {
        if (runIdRef.current !== thisRunId) return;
        stopTimer();
        setIsLoading(false);
        setMode("compose");
        setErrorMsg(err instanceof Error ? err.message : "Failed to run audit");
      }
    },
    [stopTimer]
  );

  const handleReplayInspection = useCallback(() => {
    if (!activeAudit || boundAuditId !== activeAudit.id || uploadedDocs.length === 0) return;
    stopTimer();
    const thisRunId = ++runIdRef.current;
    setLiveAuditDraft(activeAudit);
    setIsReplaying(true);
    setElapsedMs(0);

    const startedAt = performance.now();
    intervalRef.current = window.setInterval(() => {
      if (runIdRef.current !== thisRunId) return;
      const delta = performance.now() - startedAt;
      if (delta >= TOTAL_PIPELINE_MS) {
        stopTimer();
        setElapsedMs(TOTAL_PIPELINE_MS);
        setIsReplaying(false);
      } else {
        setElapsedMs(delta);
      }
    }, 60);
  }, [activeAudit, boundAuditId, uploadedDocs.length, stopTimer]);

  const inspectionDocs: InspectionDocInput[] = useMemo(() => {
    return MANDATORY_DOCS.map((spec) => {
      const slotItem = docBySlot.get(spec.key)?.[0];
      return slotItem
        ? {
            slotKey: spec.key,
            slotIndex: spec.num,
            slotTitle: spec.shortLabel,
            file: slotItem.file,
          }
        : null;
    }).filter((item): item is InspectionDocInput => Boolean(item));
  }, [docBySlot]);

  const handleRunAuditClick = () => {
    if (uploadedDocs.length === 0 || isClassifying) return;

    if (hasDuplicateEpht) {
      setErrorMsg(
        `Only 1 authoritative MPEDA e-PHT Lab Report (Doc 04) is permitted per lot (${duplicateEphtCount} attached). Remove ${duplicateEphtCount - 1} extra Doc 04 file before running the audit.`
      );
      return;
    }

    // Strict Inline Incomplete-Dossier Refusal (ZERO browser alerts/popups/toasts)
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

    const validDocs = uploadedDocs.filter((d) => d.docType !== "unrecognized");
    void executeRealAudit(validDocs);
  };

  const handleDismissGuideForever = () => {
    try {
      window.localStorage.setItem(DOCS_GUIDE_DISMISSED_KEY, "true");
    } catch {
      // Ignore
    }
    setDocsGuideOpen(false);
  };

  const headerTone = {
    crimson: "bg-crimson-soft border-crimson text-on-crimson-soft",
    sage: "bg-sage-soft border-sage text-on-sage-soft",
    ochre: "bg-ochre-soft border-ochre text-on-ochre-soft",
  };
  const pillTone = {
    crimson: "bg-crimson-soft text-on-crimson-soft",
    sage: "bg-sage-soft text-on-sage-soft",
    ochre: "bg-ochre-soft text-on-ochre-soft",
  };

  const fdaContext: FdaRefusalsContext = activeAudit?.fdaContext ?? {
    source: "local-fallback-cache",
    sourceLabel: `FDA Refusals Cache (${fdaFallback.cachedAt})`,
    checkedAt: activeAudit?.timestamp ?? fdaFallback.cachedAt,
    activeAlerts: fdaFallback.activeAlerts.map((a) => a.importAlert),
    recentRefusals: fdaFallback.recentRefusals,
  };

  const canClickRunAudit = uploadedDocs.length > 0 && !isClassifying && !hasDuplicateEpht;
  const qmBrief = useMemo(
    () => (activeAudit ? buildQualityManagerBrief(activeAudit) : null),
    [activeAudit]
  );

  return (
    <AppShell activeNav="audit" onNewAuditClick={handleResetToComposer}>
      {mode === "compose" ? (
        /* SCREEN 1A — Document Dropzone Vault & 5-Document Readiness Checklist */
        <div className="flex-1 flex flex-col items-center justify-center p-6 sm:p-gutter-xl">
          <div className="w-full max-w-2xl mx-auto flex flex-col items-center gap-gutter-lg">
            <h1 className="font-display text-[34px] leading-[40px] sm:text-display-lg text-on-surface text-center text-balance">
              {GREETINGS[greetingIdx]}
            </h1>

            <div className="w-full flex flex-col gap-gutter-sm">
              {/* Top Utility Strip */}
              <div className="flex items-center justify-between gap-gutter-sm px-1">
                <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  {presentDocKeys.length} of 5 mandatory records verified
                  {isClassifying ? " · Classifying files..." : ""}
                </span>
                <button
                  type="button"
                  onClick={() => setDocsGuideOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-surface-elevated border border-outline text-on-surface hover:border-outline-strong font-label text-label-sm transition-colors duration-state-change ease-out cursor-pointer"
                >
                  <span
                    className="material-symbols-outlined text-[15px] text-terracotta"
                    aria-hidden="true"
                  >
                    help_outline
                  </span>
                  <span>? Required Docs Guide</span>
                </button>
              </div>

              {/* Hidden shared file input for "+ Upload Remaining Documents" */}
              <input
                ref={uploadInputRef}
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                className="hidden"
                onChange={(e) => {
                  void handleUploadFiles(e.target.files);
                  e.currentTarget.value = "";
                }}
              />

              {/* Tactile Document Dropzone & Camera Scanner Vault */}
              <section
                aria-label="Document Dropzone and Camera Scanner Vault"
                className="w-full bg-surface-elevated border border-outline rounded-xl p-gutter-lg flex flex-col gap-gutter-md shadow-sm"
              >
                <div
                  onDragEnter={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsDragging(true);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsDragging(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsDragging(false);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsDragging(false);
                    void handleUploadFiles(extractFilesFromDataTransfer(e.dataTransfer));
                  }}
                  className={`rounded-xl border-2 border-dashed px-5 py-7 flex flex-col items-center justify-center text-center gap-gutter-md transition-colors duration-state-change ease-out ${
                    isDragging
                      ? "border-terracotta bg-terracotta-soft/35"
                      : "border-outline-strong bg-surface/75 hover:border-espresso/45"
                  }`}
                >
                  <div className="w-11 h-11 rounded-full bg-surface-elevated border border-outline flex items-center justify-center text-terracotta">
                    <span
                      className={`material-symbols-outlined text-[24px] ${
                        isClassifying ? "animate-spin" : ""
                      }`}
                      aria-hidden="true"
                    >
                      {isClassifying ? "progress_activity" : "upload_file"}
                    </span>
                  </div>

                  <div className="flex flex-col gap-1 max-w-md">
                    <p className="font-title text-title-lg text-on-surface">
                      Drag &amp; drop pond certificates, lab PDFs, or an entire folder here
                    </p>
                    <p className="font-body text-body-sm text-on-surface-variant">
                      Uploaded files are auto-classified 1-to-1 into the 5 mandatory pre-harvest slots below (`.pdf`, `.png`, `.jpg`, `.jpeg`).
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-gutter-sm">
                    <label className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-espresso text-on-espresso hover:bg-espresso-hover font-label text-label-lg transition-colors duration-state-change ease-out cursor-pointer">
                      <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                        folder_open
                      </span>
                      <span>Upload PDFs / Images</span>
                      <input
                        type="file"
                        multiple
                        accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                        className="hidden"
                        onChange={(e) => {
                          void handleUploadFiles(e.target.files);
                          e.currentTarget.value = "";
                        }}
                      />
                    </label>

                    <button
                      type="button"
                      onClick={() => folderInputRef.current?.click()}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-surface-elevated border border-outline-strong text-espresso hover:bg-surface-subtle font-label text-label-lg transition-colors duration-state-change ease-out cursor-pointer"
                    >
                      <span
                        className="material-symbols-outlined text-[18px] text-terracotta"
                        aria-hidden="true"
                      >
                        drive_folder_upload
                      </span>
                      <span>Upload Folder</span>
                    </button>
                    <input
                      ref={folderInputRef}
                      type="file"
                      multiple
                      {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
                      className="hidden"
                      onChange={(e) => {
                        void handleUploadFiles(e.target.files);
                        e.currentTarget.value = "";
                      }}
                    />

                    <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-surface-elevated border-2 border-espresso text-espresso hover:bg-surface-subtle font-label text-label-lg transition-colors duration-state-change ease-out cursor-pointer">
                      <span
                        className="material-symbols-outlined text-[18px] text-terracotta"
                        aria-hidden="true"
                      >
                        photo_camera
                      </span>
                      <span>Scan with Camera</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="hidden"
                        onChange={(e) => {
                          void handleUploadFiles(e.target.files);
                          e.currentTarget.value = "";
                        }}
                      />
                    </label>
                  </div>
                </div>

                {/* Unrecognized Document Warnings */}
                {unrecognizedDocs.length > 0 && (
                  <div className="flex flex-col gap-2">
                    {unrecognizedDocs.map((item) => (
                      <div
                        key={item.id}
                        role="alert"
                        className="rounded-lg border border-ochre/65 bg-ochre-soft/75 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="material-symbols-outlined text-[17px] text-ochre shrink-0"
                            aria-hidden="true"
                          >
                            warning
                          </span>
                          <span className="font-mono text-mono-sm font-semibold text-on-ochre-soft truncate">
                            {item.name}
                          </span>
                          <span className="font-body text-body-sm text-on-ochre-soft">
                            — Unrecognized document — please upload one of the 5 required pre-harvest records.
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <select
                            aria-label={`Assign category for ${item.name}`}
                            value={item.docType}
                            onChange={(e) =>
                              handleReassignDocType(item.id, e.target.value as ClassifiedDocType)
                            }
                            className="px-2 py-0.5 rounded-full bg-surface-elevated border border-ochre/60 font-label text-[11px] text-on-surface focus:outline-none focus:border-espresso cursor-pointer"
                          >
                            <option value="unrecognized">Assign slot…</option>
                            {CATEGORY_OVERRIDE_OPTIONS.map((opt) => (
                              <option key={opt.key} value={opt.key}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => handleRemoveDoc(item.id)}
                            aria-label={`Remove ${item.name}`}
                            className="text-on-ochre-soft hover:text-espresso p-0.5 cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                              close
                            </span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {errorMsg && (
                  <div
                    role="alert"
                    className="rounded-lg border border-crimson bg-crimson-soft px-4 py-3 text-body-sm text-on-crimson-soft"
                  >
                    {errorMsg}
                  </div>
                )}

                {/* Vault Action Footer */}
                <div className="flex flex-wrap items-center justify-between gap-gutter-sm pt-gutter-sm border-t border-outline">
                  <span
                    className={`font-body text-body-sm ${
                      hasDuplicateEpht ? "font-semibold text-crimson" : "text-on-surface-variant"
                    }`}
                  >
                    {uploadedDocs.length === 0
                      ? "Upload all 5 required pre-harvest documents to begin audit"
                      : hasDuplicateEpht
                        ? `Only 1 Doc 04 (MPEDA e-PHT Lab Report) allowed (${duplicateEphtCount} attached) — remove extra Doc 04 file to run audit.`
                        : missingDocKeys.length === 0
                          ? "All 5 mandatory documents verified — ready for 4-agent export gate."
                          : `${presentDocKeys.length} of 5 mandatory documents attached (${missingDocKeys.length} missing).`}
                  </span>

                  <button
                    type="button"
                    disabled={!canClickRunAudit}
                    onClick={handleRunAuditClick}
                    title={
                      hasDuplicateEpht
                        ? "Remove duplicate Doc 04 files (only 1 MPEDA e-PHT report allowed)"
                        : uploadedDocs.length === 0
                          ? "Upload all 5 required pre-harvest documents to begin audit"
                          : "Run 4-agent pre-harvest compliance audit"
                    }
                    className={
                      canClickRunAudit
                        ? "inline-flex items-center justify-center gap-1.5 px-6 py-2.5 rounded-full bg-terracotta text-on-terracotta hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-espresso transition-opacity duration-state-change ease-out cursor-pointer"
                        : "inline-flex items-center justify-center gap-1.5 px-6 py-2.5 rounded-full bg-surface-subtle border border-outline text-on-surface-variant opacity-60 cursor-not-allowed"
                    }
                  >
                    <span className="font-label text-label-lg">Run Audit ↑</span>
                  </button>
                </div>
              </section>

              {/* Strict Inline Incomplete-Dossier Refusal Notice (ZERO popups/alerts/toasts) */}
              {incompleteNotice && (
                <section
                  role="alert"
                  aria-live="polite"
                  className="w-full rounded-xl border-2 border-crimson/70 bg-crimson-soft/85 p-gutter-md flex flex-col gap-3"
                >
                  <div className="flex items-start gap-2.5">
                    <span
                      className="material-symbols-outlined text-[20px] text-crimson mt-0.5 shrink-0"
                      aria-hidden="true"
                    >
                      gpp_bad
                    </span>
                    <div className="flex flex-col gap-1">
                      <h2 className="font-title text-title-md text-on-crimson-soft">
                        {incompleteNotice.message}
                      </h2>
                      <p className="font-body text-body-sm text-on-crimson-soft/90">
                        Export clearance cannot be issued until all 5 mandatory pre-harvest records are verified.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pl-7">
                    {MANDATORY_DOCS.map((spec) => {
                      const isPresent = incompleteNotice.presentDocs.includes(spec.key);
                      return (
                        <div
                          key={spec.key}
                          className={`flex items-center gap-2 font-body text-body-sm ${
                            isPresent ? "text-on-sage-soft font-medium" : "text-on-crimson-soft font-semibold"
                          }`}
                        >
                          <span aria-hidden="true">{isPresent ? "✓" : "✗"}</span>
                          <span>{spec.title}</span>
                        </div>
                      );
                    })}
                  </div>

                  <div className="pl-7 pt-1">
                    <button
                      type="button"
                      onClick={() => uploadInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-espresso text-on-espresso hover:bg-espresso-hover font-label text-label-sm cursor-pointer transition-colors"
                    >
                      <span>+ Upload Remaining Documents</span>
                    </button>
                  </div>
                </section>
              )}

              {/* 5-Document Readiness Checklist Integrated Directly Below Dropzone */}
              <section
                aria-label="5-Document Readiness Checklist"
                className="w-full bg-surface-elevated border border-outline rounded-xl divide-y divide-outline overflow-hidden"
              >
                {MANDATORY_DOCS.map((spec) => {
                  const slotItems = docBySlot.get(spec.key) ?? [];
                  const isAttached = slotItems.length > 0;
                  return (
                    <div
                      key={spec.key}
                      className={`px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 transition-colors ${
                        isAttached ? "bg-sage-soft/45" : "bg-surface-elevated"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`material-symbols-outlined text-[18px] shrink-0 ${
                            isAttached ? "text-sage" : "text-on-surface-variant/60"
                          }`}
                          aria-hidden="true"
                        >
                          {isAttached ? "check_box" : "check_box_outline_blank"}
                        </span>
                        <span
                          className={`font-body text-[14px] leading-snug ${
                            isAttached ? "font-semibold text-on-sage-soft" : "text-on-surface"
                          }`}
                        >
                          {spec.title}
                        </span>
                        {slotItems.length > 1 && (
                          <span
                            className={`font-mono text-[10px] px-2 py-0.5 rounded-full border shrink-0 ${
                              spec.key === "mpeda_epht"
                                ? "bg-crimson-soft border-crimson/55 text-on-crimson-soft"
                                : "bg-ochre-soft border-ochre/50 text-on-ochre-soft"
                            }`}
                          >
                            {spec.key === "mpeda_epht"
                              ? `${slotItems.length} files · Remove extra (max 1 Doc 04)`
                              : `${slotItems.length} files in slot · Re-assign if needed`}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {isAttached ? (
                          slotItems.map((item) => (
                            <div
                              key={item.id}
                              className="inline-flex items-center gap-1"
                            >
                              <div className="inline-flex items-center rounded-full bg-surface-elevated border border-sage/50 text-on-surface">
                                <button
                                  type="button"
                                  onClick={() => setPreviewDoc(item)}
                                  title="Click to preview uploaded file"
                                  className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-0.5 font-mono text-[11px] hover:underline cursor-pointer"
                                >
                                  <span
                                    className="material-symbols-outlined text-[13px] text-sage"
                                    aria-hidden="true"
                                  >
                                    {item.kind === "image" ? "image" : "description"}
                                  </span>
                                  <span className="max-w-[165px] truncate">{item.name}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveDoc(item.id)}
                                  aria-label={`Remove ${item.name}`}
                                  className="pr-2 pl-0.5 py-0.5 text-on-surface-variant hover:text-crimson cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
                                    close
                                  </span>
                                </button>
                              </div>

                              <select
                                aria-label={`Category for ${item.name}`}
                                value={item.docType}
                                onChange={(e) =>
                                  handleReassignDocType(item.id, e.target.value as ClassifiedDocType)
                                }
                                title="Re-assign document slot"
                                className="px-2 py-0.5 rounded-full bg-surface border border-outline hover:border-outline-strong font-label text-[11px] text-on-surface-variant hover:text-on-surface focus:outline-none focus:border-terracotta cursor-pointer"
                              >
                                {CATEGORY_OVERRIDE_OPTIONS.map((opt) => (
                                  <option key={opt.key} value={opt.key}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                          ))
                        ) : (
                          <span className="font-mono text-[11px] text-on-surface-variant">
                            Missing
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </section>
            </div>
          </div>
        </div>
      ) : (
        /* SCREEN 1B — Split-Screen Live Agent Inspection + Verdict Card */
        <div className="flex-1 flex flex-col justify-between">
          <div
            className={`w-full mx-auto px-4 sm:px-gutter-xl pt-gutter-lg pb-gutter-lg flex flex-col gap-gutter-lg transition-[max-width] duration-300 ${
              (isLoading || isReplaying) && inspectionDocs.length > 0
                ? "max-w-7xl"
                : "max-w-[960px]"
            }`}
          >
            {/* Submitted Dossier Header Chips + Replay Live Inspection */}
            <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
              <div className="flex flex-wrap items-center gap-gutter-xs min-w-0">
                {(activeAudit?.files ?? submittedFiles ?? uploadedDocs.map((d) => d.name)).map((fname, idx) => (
                  <span
                    key={`${idx}-${fname}`}
                    className="font-mono text-mono-sm px-3 py-1 rounded-2xl bg-surface-elevated border border-outline text-on-surface tabular-nums max-w-full sm:max-w-[260px] break-all"
                  >
                    {fname}
                  </span>
                ))}
              </div>

              <div className="flex items-center gap-2">
                {activeAudit && boundAuditId === activeAudit.id && !isLoading && !isReplaying && inspectionDocs.length > 0 && (
                  <button
                    type="button"
                    onClick={handleReplayInspection}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-terracotta-soft border border-terracotta/55 hover:border-terracotta text-on-terracotta-soft font-label text-label-sm cursor-pointer transition-colors"
                  >
                    <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                      play_circle
                    </span>
                    <span>Replay Live Inspection</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleResetToComposer}
                  className="px-3.5 py-1 rounded-full bg-surface-elevated border border-outline hover:border-outline-strong text-on-surface font-label text-label-sm cursor-pointer transition-colors"
                >
                  + New Pond Audit
                </button>
              </div>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="rounded-lg border border-crimson bg-crimson-soft px-4 py-3 text-body-sm text-on-crimson-soft"
              >
                {errorMsg}
              </div>
            )}

            {/* Split-Screen Live Agent Document Inspection Workspace (during active run or replay) */}
            {(isLoading || isReplaying) && inspectionDocs.length > 0 && (
              <LiveDocumentInspector
                docs={inspectionDocs}
                auditResult={liveAuditDraft ?? activeAudit}
                elapsedMs={elapsedMs}
                isRunning={isLoading || isReplaying}
                onCloseReplay={
                  isReplaying
                    ? () => {
                        stopTimer();
                        setIsReplaying(false);
                        setElapsedMs(TOTAL_PIPELINE_MS);
                      }
                    : undefined
                }
              />
            )}

            {/* Collapsible Agent Activity Accordion Box (shown after completion) */}
            {activeAudit && !isLoading && (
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
                      onClick={() => setAccordionOpen((v) => !v)}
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
                          {(TOTAL_PIPELINE_MS / 1000).toFixed(1)}s
                        </span>
                        <span
                          className="material-symbols-outlined text-[18px] text-on-surface-variant"
                          aria-hidden="true"
                        >
                          {accordionOpen ? "expand_more" : "chevron_right"}
                        </span>
                      </div>
                    </button>

                    {accordionOpen && (
                      <div
                        id="agent-steps-list"
                        className="px-gutter-md pb-gutter-md pt-gutter-xs border-t border-outline flex flex-col gap-gutter-sm"
                      >
                        {activeAudit.steps.map((st, idx) => {
                          const isExpanded = expandedAgentId === st.id;
                          const stageMeta = LIVE_AGENT_STAGES[idx];
                          return (
                            <div key={st.id} className="flex flex-col gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedAgentId((cur) => (cur === st.id ? null : st.id))
                                }
                                aria-expanded={isExpanded}
                                className="flex items-start justify-between gap-gutter-sm text-left rounded px-1.5 py-1 hover:bg-surface transition-colors cursor-pointer"
                              >
                                <div className="flex items-start gap-gutter-sm">
                                  <span
                                    className={`material-symbols-outlined text-[16px] mt-0.5 shrink-0 ${
                                      st.status === "failed"
                                        ? "text-crimson"
                                        : st.status === "warning"
                                          ? "text-ochre"
                                          : "text-sage"
                                    }`}
                                    aria-hidden="true"
                                  >
                                    {st.status === "failed"
                                      ? "error"
                                      : st.status === "warning"
                                        ? "warning"
                                        : "check_circle"}
                                  </span>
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
                                    <span className="text-on-sage-soft font-semibold">
                                      Tool Output:
                                    </span>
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
            )}

            {/* Verdict Card + Integrity Alert + Safe Harvest Timeline + 4-Country MRL Cards */}
            {activeAudit && !isLoading && (
              <motion.section
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.24, ease: [0.2, 0, 0, 1] }}
                aria-labelledby="verdict-heading"
                className="bg-surface-elevated border border-outline rounded-lg p-gutter-lg flex flex-col gap-gutter-md"
              >
                <header
                  className={`rounded border p-gutter-md flex flex-col gap-1 ${
                    headerTone[activeAudit.tone]
                  }`}
                >
                  <h1 id="verdict-heading" className="font-title text-title-lg">
                    {activeAudit.header}
                  </h1>
                  <p className="font-body text-body-sm text-pretty">{activeAudit.summary}</p>
                </header>

                {/* Cross-Document Integrity Mismatch Alert Card */}
                {activeAudit.integrityAlert?.detected && (
                  <div
                    role="alert"
                    className="rounded-lg border-2 border-crimson bg-crimson-soft/80 px-4 py-3.5 flex flex-col gap-2"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="material-symbols-outlined text-[20px] text-crimson shrink-0"
                        aria-hidden="true"
                      >
                        fact_check
                      </span>
                      <h2 className="font-title text-title-md text-on-crimson-soft">
                        Document Integrity Mismatch Alert
                      </h2>
                    </div>
                    <ul className="space-y-1.5 pl-7">
                      {activeAudit.integrityAlert.conflicts.map((conflict, idx) => (
                        <li key={idx} className="font-body text-body-sm text-on-crimson-soft">
                          <span className="font-semibold">{conflict.field}:</span> {conflict.details}{" "}
                          <span className="font-mono text-[11px] opacity-85">
                            [{conflict.conflictingFiles.join(" · ")}]
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Financial Risk Prevented Callout on Blocked Lots */}
                {activeAudit.verdictStatus === "Blocked" && (
                  <div
                    role="status"
                    className="rounded-lg border border-crimson/55 bg-crimson-soft/75 px-4 py-3 flex items-start gap-3"
                  >
                    <span
                      className="material-symbols-outlined text-[20px] text-crimson mt-0.5 shrink-0"
                      aria-hidden="true"
                    >
                      shield_locked
                    </span>
                    <div className="flex flex-col gap-0.5">
                      <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-on-crimson-soft">
                        Financial Risk Prevented
                      </span>
                      <p className="font-body text-body-md font-semibold text-on-crimson-soft">
                        ~₹{(activeAudit.preventedLossInrCr || 1.14).toFixed(2)} Cr avg container loss &amp; US FDA DWPE Red List risk avoided — Lok Sabha Q.2565
                      </p>
                    </div>
                  </div>
                )}

                {/* Safe Harvest Date Calculator Horizontal Timeline */}
                {activeAudit.safeHarvestTimeline?.required && (
                  <div className="rounded-lg border border-ochre/65 bg-ochre-soft/65 p-4 flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="material-symbols-outlined text-[19px] text-ochre shrink-0"
                          aria-hidden="true"
                        >
                          event_upcoming
                        </span>
                        <h2 className="font-title text-title-md text-on-ochre-soft">
                          Safe Harvest Date Calculator ({activeAudit.safeHarvestTimeline.drugName} ·{" "}
                          {activeAudit.safeHarvestTimeline.withdrawalDays}-Day Withdrawal)
                        </h2>
                      </div>
                      <span className="font-mono text-[11px] px-2.5 py-0.5 rounded-full bg-surface-elevated border border-ochre/50 text-on-ochre-soft">
                        Planned Harvest {activeAudit.safeHarvestTimeline.plannedHarvestDate} is{" "}
                        {activeAudit.safeHarvestTimeline.daysShort}d too early
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                      <div className="bg-surface-elevated border border-outline rounded p-2.5 flex flex-col gap-0.5">
                        <span className="font-mono text-[10px] uppercase text-on-surface-variant">
                          {activeAudit.safeHarvestTimeline.drugAppliedDateVerified === false
                            ? "1. Est. Baseline Date"
                            : "1. Drug Applied"}
                        </span>
                        <span className="font-mono text-mono-md text-on-surface font-semibold tabular-nums">
                          {activeAudit.safeHarvestTimeline.drugAppliedDateVerified === false
                            ? activeAudit.extracted.inputsUsed.length > 0 ||
                              (activeAudit.extracted.documentClaims ?? []).some(
                                (c) => c.docType === "input_log"
                              ) ||
                              activeAudit.files.some((f) => /03|input|medicine/i.test(f))
                              ? "Application date unverified (Doc 03)"
                              : "Unverified (Doc 03 omitted)"
                            : activeAudit.safeHarvestTimeline.drugAppliedDate}
                        </span>
                      </div>
                      <div className="bg-surface-elevated border border-outline rounded p-2.5 flex flex-col gap-0.5">
                        <span className="font-mono text-[10px] uppercase text-on-surface-variant">
                          2. Withdrawal Complete
                        </span>
                        <span className="font-mono text-mono-md text-on-surface font-semibold tabular-nums">
                          {activeAudit.safeHarvestTimeline.withdrawalCompleteDate}
                        </span>
                      </div>
                      <div className="bg-surface-elevated border border-outline rounded p-2.5 flex flex-col gap-0.5">
                        <span className="font-mono text-[10px] uppercase text-on-surface-variant">
                          3. Book e-PHT (5d Prior)
                        </span>
                        <span className="font-mono text-mono-md text-on-ochre-soft font-semibold tabular-nums">
                          {activeAudit.safeHarvestTimeline.earliestEphtBookingDate}
                        </span>
                      </div>
                      <div
                        className={`rounded p-2.5 flex flex-col gap-0.5 border ${
                          activeAudit.verdictStatus === "Export Ready"
                            ? "bg-sage-soft border-sage/60"
                            : "bg-surface-elevated border-ochre/50"
                        }`}
                      >
                        <span
                          className={`font-mono text-[10px] uppercase ${
                            activeAudit.verdictStatus === "Export Ready"
                              ? "text-on-sage-soft"
                              : "text-on-surface-variant"
                          }`}
                        >
                          {activeAudit.verdictStatus === "Blocked"
                            ? "4. Earliest Sample / Harvest (+ Fresh e-PHT)"
                            : activeAudit.verdictStatus === "Partially Eligible"
                              ? activeAudit.safeHarvestTimeline.activeTreatmentWithdrawalHold
                                ? "4. Withdrawal End (+ Passing Retest)"
                                : "4. Post-Hold Target (+ Passing Retest)"
                              : "4. Earliest Safe Harvest"}
                        </span>
                        <span
                          className={`font-mono text-mono-md font-semibold tabular-nums ${
                            activeAudit.verdictStatus === "Export Ready"
                              ? "text-on-sage-soft"
                              : "text-on-ochre-soft"
                          }`}
                        >
                          {activeAudit.safeHarvestTimeline.earliestSafeHarvestDate}
                        </span>
                        {activeAudit.verdictStatus !== "Export Ready" && (
                          <span className="font-body text-[10px] text-on-surface-variant">
                            Clearance requires a passing post-withdrawal retest
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* 4-Country MRL Eligibility Cards with Visual Threshold Bars */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-sm items-stretch">
                  {activeAudit.markets.map((m) => {
                    const holdsAllMarkets = Boolean(
                      qmBrief && qmBrief.destination.eligibleMarketsLabel.startsWith("NONE")
                    );
                    const isRecertHold =
                      activeAudit.verdictLabel === "HOLD — RE-CERTIFICATION REQUIRED" ||
                      activeAudit.verdictStatus === "Blocked";
                    const heldOverPass = holdsAllMarkets && m.status === "Pass";
                    const heldOverDelay = holdsAllMarkets && isRecertHold && m.status === "Delay";
                    const displayStatus: typeof m.status =
                      heldOverPass || heldOverDelay
                        ? isRecertHold
                          ? "Fail"
                          : "Delay"
                        : m.status;
                    const displayTone: typeof m.tone =
                      heldOverPass || heldOverDelay
                        ? isRecertHold
                          ? "crimson"
                          : "ochre"
                        : m.tone;
                    const displayReason = heldOverPass
                      ? `Residue limit met (${m.measured}) — export HELD pending lot clearance`
                      : heldOverDelay
                        ? `${m.reason}; HELD pending dossier verification`
                        : m.reason;
                    const displayMarket =
                      heldOverPass || heldOverDelay
                        ? { ...m, status: displayStatus, tone: displayTone, reason: displayReason }
                        : m;
                    return (
                      <div
                        key={m.code}
                        className="bg-surface border border-outline rounded p-gutter-sm flex flex-col justify-between gap-gutter-xs h-full"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-label text-label-lg text-on-surface">{m.name}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full font-label text-label-sm shrink-0 ${
                              pillTone[displayTone]
                            }`}
                          >
                            {displayStatus}
                          </span>
                        </div>

                        <div className="font-mono text-mono-sm text-on-surface tabular-nums pt-1 border-t border-outline">
                          <div>{m.measured}</div>
                          <div className="text-on-surface-variant">Limit: {m.limit}</div>
                        </div>

                        <MarketMrlThresholdBar market={displayMarket} />

                        <p className="font-body text-body-sm text-on-surface-variant pt-1 border-t border-outline">
                          {displayReason}
                        </p>
                      </div>
                    );
                  })}
                </div>

                {/* Quality Manager Decision Brief: What Was Found + Export Destination Routing + Action Checklist */}
                {qmBrief && (
                  <div className="flex flex-col gap-gutter-md pt-1">
                    {/* 1. What Was Found (Plain-English Audit Findings) */}
                    <section
                      aria-label="What was found"
                      className="rounded-lg border border-outline bg-surface p-4 flex flex-col gap-2.5"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="material-symbols-outlined text-[18px] text-espresso shrink-0"
                          aria-hidden="true"
                        >
                          assignment
                        </span>
                        <h2 className="font-title text-title-md text-on-surface">
                          What Was Found — Plain-English Audit Findings
                        </h2>
                      </div>
                      <ul className="space-y-2">
                        {qmBrief.findings.map((finding, idx) => {
                          const dotClass =
                            finding.severity === "critical"
                              ? "bg-crimson"
                              : finding.severity === "warning"
                                ? "bg-ochre"
                                : "bg-sage";
                          const titleClass =
                            finding.severity === "critical"
                              ? "text-on-crimson-soft"
                              : finding.severity === "warning"
                                ? "text-on-ochre-soft"
                                : "text-on-sage-soft";
                          const severityLabel =
                            finding.severity === "critical"
                              ? "CRITICAL"
                              : finding.severity === "warning"
                                ? "WARNING"
                                : "VERIFIED";
                          const badgeClass =
                            finding.severity === "critical"
                              ? "bg-crimson-soft text-on-crimson-soft border-crimson/35"
                              : finding.severity === "warning"
                                ? "bg-ochre-soft text-on-ochre-soft border-ochre/35"
                                : "bg-sage-soft text-on-sage-soft border-sage/35";
                          return (
                            <li
                              key={`${finding.title}-${idx}`}
                              className="rounded border border-outline/80 bg-surface-elevated px-3.5 py-2.5 flex items-start gap-2.5"
                            >
                              <span
                                className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${dotClass}`}
                                aria-hidden="true"
                              />
                              <div className="flex flex-col gap-0.5 min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span
                                    className={`font-mono text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded border ${badgeClass}`}
                                  >
                                    {severityLabel}
                                  </span>
                                  <span className={`font-label text-label-lg ${titleClass}`}>
                                    {finding.title}
                                  </span>
                                </div>
                                <p className="font-body text-body-sm text-on-surface leading-relaxed text-pretty">
                                  {finding.detail}
                                </p>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </section>

                    {/* 2. Where Can This Lot Be Exported? */}
                    <section
                      aria-label="Where can this lot be exported"
                      className={`rounded-lg border p-4 flex flex-col gap-2 ${
                        qmBrief.destination.caseType === "cleared_all"
                          ? "bg-sage-soft/75 border-sage/65 text-on-sage-soft"
                          : qmBrief.destination.caseType === "partial_split"
                            ? "bg-ochre-soft/75 border-ochre/65 text-on-ochre-soft"
                            : "bg-crimson-soft/75 border-crimson/65 text-on-crimson-soft"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="material-symbols-outlined text-[19px] shrink-0"
                          aria-hidden="true"
                        >
                          public
                        </span>
                        <h2 className="font-title text-title-md">
                          Where Can This Lot Be Exported?
                        </h2>
                      </div>
                      <p className="font-body text-body-md font-semibold">
                        {qmBrief.destination.headline}
                      </p>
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

                    {/* 3. Required Next Steps for Quality Manager */}
                    <section
                      aria-label="Required next steps for quality manager"
                      className="rounded-lg border border-outline bg-surface p-4 flex flex-col gap-2.5"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="material-symbols-outlined text-[18px] text-terracotta shrink-0"
                          aria-hidden="true"
                        >
                          checklist
                        </span>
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
                            <span className="font-mono text-mono-sm font-semibold px-2 py-0.5 rounded bg-surface-elevated border border-outline text-terracotta shrink-0">
                              {idx + 1}
                            </span>
                            <span className="text-pretty">{step}</span>
                          </li>
                        ))}
                      </ol>
                    </section>
                  </div>
                )}

                {/* Collapsible "Live US FDA Border Refusals Context" Pill */}
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      aria-expanded={fdaContextOpen}
                      aria-controls="fda-refusals-drawer"
                      onClick={() => setFdaContextOpen((v) => !v)}
                      className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-surface border border-outline hover:border-outline-strong text-on-surface font-label text-label-sm transition-colors duration-state-change ease-out cursor-pointer"
                    >
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          fdaContext.source === "live-fda-api" ? "bg-sage" : "bg-ochre"
                        }`}
                        aria-hidden="true"
                      />
                      <span>Live US FDA Border Refusals Context</span>
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-surface-subtle text-on-surface-variant">
                        {fdaContext.source === "live-fda-api" ? "Live API" : "FDA Cache"}
                      </span>
                      <span
                        className="material-symbols-outlined text-[16px] text-on-surface-variant"
                        aria-hidden="true"
                      >
                        {fdaContextOpen ? "expand_less" : "expand_more"}
                      </span>
                    </button>
                  </div>

                  {fdaContextOpen && (
                    <div
                      id="fda-refusals-drawer"
                      className="rounded-lg border border-outline bg-surface p-3.5 flex flex-col gap-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-outline pb-2">
                        <span className="font-mono text-mono-sm text-on-surface font-semibold">
                          {fdaContext.sourceLabel} · Active Alerts {fdaContext.activeAlerts.join(", ")}
                        </span>
                        <span className="font-mono text-[11px] text-on-surface-variant">
                          Checked: {fdaContext.checkedAt}
                        </span>
                      </div>

                      <div className="divide-y divide-outline">
                        {fdaContext.recentRefusals.map((ref, idx) => (
                          <div
                            key={`${ref.importAlert}-${idx}`}
                            className="py-2 grid grid-cols-1 sm:grid-cols-12 gap-1.5 sm:gap-3 items-baseline text-body-sm"
                          >
                            <div className="sm:col-span-2 font-mono text-mono-sm text-on-crimson-soft font-semibold">
                              IA {ref.importAlert}
                            </div>
                            <div className="sm:col-span-4 font-body text-on-surface font-medium">
                              {ref.substance}
                            </div>
                            <div className="sm:col-span-3 font-body text-on-surface-variant">
                              {ref.origin} · {ref.refusalDate}
                            </div>
                            <div className="sm:col-span-3 font-mono text-[11px] text-on-surface-variant sm:text-right">
                              {ref.action}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <footer className="flex flex-wrap items-center justify-between gap-gutter-sm pt-gutter-sm border-t border-outline">
                  <div className="flex flex-col gap-0.5">
                    <span className="font-mono text-mono-sm text-on-surface-variant">
                      {activeAudit.lotId} · {activeAudit.farmId} ·{" "}
                      {formatTonnageMt(
                        activeAudit.extracted.tonnageMt,
                        activeAudit.extracted.tonnageVerified
                      )}{" "}
                      · Auto-saved to History
                    </span>
                    {activeAudit.sha256Seal && (
                      <span className="font-mono text-[10px] text-on-surface-variant/80">
                        SHA-256 Seal: {activeAudit.sha256Seal.slice(0, 24)}…
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void downloadAuditPdfReport(activeAudit);
                    }}
                    className="inline-flex items-center justify-center gap-gutter-sm px-6 py-2.5 rounded-full bg-espresso text-on-espresso hover:bg-espresso-hover transition-colors duration-state-change ease-out cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      picture_as_pdf
                    </span>
                    <span className="font-label text-label-lg">Download Final PDF Report</span>
                  </button>
                </footer>
              </motion.section>
            )}
          </div>
        </div>
      )}

      {/* Modal 1: Uploaded Document Content Preview */}
      {previewDoc && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="doc-preview-title"
          className="fixed inset-0 z-50 bg-espresso/45 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setPreviewDoc(null)}
        >
          <div
            className="w-full max-w-lg bg-surface-elevated border border-outline rounded-xl shadow-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="px-6 py-4 border-b border-outline flex items-start justify-between gap-4">
              <div>
                <p className="font-mono text-mono-sm text-terracotta uppercase">
                  {MANDATORY_DOCS.find((d) => d.key === previewDoc.docType)?.title ??
                    "Uploaded Pre-Harvest Record"}
                </p>
                <h2 id="doc-preview-title" className="font-title text-title-lg text-on-surface mt-0.5">
                  {previewDoc.name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setPreviewDoc(null)}
                aria-label="Close preview"
                className="w-8 h-8 rounded-full hover:bg-surface flex items-center justify-center text-on-surface-variant cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  close
                </span>
              </button>
            </header>

            <div className="p-6 flex flex-col gap-4">
              {previewDoc.kind === "image" && previewObjectUrl && (
                <div className="rounded-lg border border-outline bg-surface p-2 flex justify-center">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={previewObjectUrl}
                    alt={previewDoc.name}
                    className="max-h-56 w-auto object-contain rounded"
                  />
                </div>
              )}

              <dl className="divide-y divide-outline border-y border-outline">
                <div className="py-2.5 flex items-baseline justify-between gap-4">
                  <dt className="font-label text-label-sm text-on-surface-variant">Classified Slot</dt>
                  <dd className="font-mono text-mono-sm text-on-sage-soft text-right">
                    {MANDATORY_DOCS.find((d) => d.key === previewDoc.docType)?.shortLabel ??
                      "Unrecognized"}
                  </dd>
                </div>
                <div className="py-2.5 flex items-baseline justify-between gap-4">
                  <dt className="font-label text-label-sm text-on-surface-variant">Classifier</dt>
                  <dd className="font-mono text-mono-sm text-on-surface text-right">
                    {previewDoc.classificationMethod} ({previewDoc.confidence})
                  </dd>
                </div>
                <div className="py-2.5 flex items-baseline justify-between gap-4">
                  <dt className="font-label text-label-sm text-on-surface-variant">File Size</dt>
                  <dd className="font-mono text-mono-sm text-on-surface">
                    {`${Math.max(1, Math.round(previewDoc.file.size / 1024))} KB`}
                  </dd>
                </div>
                <div className="py-2.5 flex items-baseline justify-between gap-4">
                  <dt className="font-label text-label-sm text-on-surface-variant">Reason</dt>
                  <dd className="font-body text-body-sm text-on-surface-variant text-right">
                    {previewDoc.classificationReason}
                  </dd>
                </div>
              </dl>
            </div>

            <footer className="px-6 py-3.5 bg-surface border-t border-outline flex justify-end gap-2">
              {previewObjectUrl && (
                <a
                  href={previewObjectUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="px-4 py-1.5 rounded-full bg-surface-elevated border border-outline text-on-surface font-label text-label-sm hover:border-outline-strong"
                >
                  Open File
                </a>
              )}
              <button
                type="button"
                onClick={() => setPreviewDoc(null)}
                className="px-4 py-1.5 rounded-full bg-espresso text-on-espresso font-label text-label-sm hover:bg-espresso-hover cursor-pointer"
              >
                Close Preview
              </button>
            </footer>
          </div>
        </div>
      )}

      {/* Modal 2: First-Time Interactive "5 Required Documents" Onboarding Guide */}
      {docsGuideOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="docs-guide-title"
          className="fixed inset-0 z-50 bg-espresso/45 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setDocsGuideOpen(false)}
        >
          <div
            className="w-full max-w-xl bg-surface-elevated border border-outline rounded-xl shadow-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="px-6 py-5 border-b border-outline flex items-start justify-between gap-4">
              <div>
                <p className="font-mono text-mono-sm text-terracotta uppercase tracking-wider">
                  Pre-Harvest Checklist
                </p>
                <h2
                  id="docs-guide-title"
                  className="font-headline text-headline-md text-on-surface mt-0.5"
                >
                  5 Required Documents for Pre-Harvest Verification
                </h2>
                <p className="font-body text-body-sm text-on-surface-variant mt-1">
                  Upload all 5 pond-lot records before harvest so AquaGate can verify residue compliance across USA, EU, Japan, and China.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDocsGuideOpen(false)}
                aria-label="Close required documents guide"
                className="w-8 h-8 rounded-full hover:bg-surface flex items-center justify-center text-on-surface-variant cursor-pointer shrink-0"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  close
                </span>
              </button>
            </header>

            <ol className="divide-y divide-outline px-6">
              {MANDATORY_DOCS.map((item) => (
                <li key={item.num} className="py-3.5 flex items-baseline gap-4">
                  <span className="font-mono text-mono-sm text-terracotta shrink-0">
                    {item.num}
                  </span>
                  <div className="flex flex-col gap-0.5">
                    <span className="font-title text-title-md text-on-surface">{item.shortLabel}</span>
                    <span className="font-body text-body-sm text-on-surface-variant">
                      {item.detail}
                    </span>
                  </div>
                </li>
              ))}
            </ol>

            <footer className="px-6 py-4 bg-surface border-t border-outline flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setDocsGuideOpen(false)}
                className="font-label text-label-sm text-on-surface-variant hover:text-on-surface cursor-pointer"
              >
                Dismiss for now
              </button>
              <button
                type="button"
                onClick={handleDismissGuideForever}
                className="px-5 py-2 rounded-full bg-espresso text-on-espresso font-label text-label-sm hover:bg-espresso-hover transition-colors cursor-pointer"
              >
                Got it, don&apos;t show again
              </button>
            </footer>
          </div>
        </div>
      )}
    </AppShell>
  );
}

export default function AuditPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-surface flex items-center justify-center font-body text-body-md text-on-surface-variant">
          Loading AquaGate Audit Gate...
        </div>
      }
    >
      <AuditWorkspaceInner />
    </Suspense>
  );
}
