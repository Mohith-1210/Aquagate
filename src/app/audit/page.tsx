"use client";

import { Suspense, useCallback, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { AppIcon } from "@/components/AppIcon";
import { AppShell } from "@/components/AppShell";
import type { EvidenceFocusRequest } from "@/components/audit/EvidenceConfidenceSection";
import { DropzoneVault } from "@/components/audit/DropzoneVault";
import { ReadinessChecklist } from "@/components/audit/ReadinessChecklist";
import { useAuditWorkspace } from "@/hooks/useAuditWorkspace";
import { EvidenceFocusProvider, useEvidenceFocus } from "@/hooks/useEvidenceFocus";
import { resolveFindingIdForProvenanceRow } from "@/lib/client/evidence-focus-state";
import { markAuditProvenanceUnlocatable } from "@/lib/client/history-storage";
import type { FieldProvenance } from "@/types/audit";

const LiveDocumentInspector = dynamic(
  () => import("@/components/LiveDocumentInspector").then((m) => m.LiveDocumentInspector),
  { ssr: false }
);
const AgentTraceAccordion = dynamic(
  () => import("@/components/audit/AgentTraceAccordion").then((m) => m.AgentTraceAccordion),
  { ssr: false }
);
const VerdictPanel = dynamic(() => import("@/components/audit/VerdictPanel").then((m) => m.VerdictPanel), {
  ssr: false,
});
const DocumentPreviewModal = dynamic(
  () => import("@/components/audit/AuditModals").then((m) => m.DocumentPreviewModal),
  { ssr: false }
);
const RequiredDocsGuideModal = dynamic(
  () => import("@/components/audit/AuditModals").then((m) => m.RequiredDocsGuideModal),
  { ssr: false }
);

function ActiveWorkspaceToolbar({
  shownFiles,
  canReplay,
  onReplay,
  onReset,
}: {
  shownFiles: string[];
  canReplay: boolean;
  onReplay: () => void;
  onReset: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
      <div className="flex flex-wrap items-center gap-gutter-xs min-w-0">
        {shownFiles.map((fname, idx) => (
          <span
            key={`${idx}-${fname}`}
            className="font-mono text-mono-sm px-3 py-1 rounded-2xl bg-surface-elevated border border-outline text-on-surface tabular-nums max-w-full sm:max-w-[260px] break-all"
          >
            {fname}
          </span>
        ))}
      </div>

      <div className="flex items-center gap-2">
        {canReplay && (
          <button
            type="button"
            onClick={onReplay}
            className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-terracotta-soft border border-terracotta/55 hover:border-terracotta text-on-terracotta-soft font-label text-label-sm cursor-pointer transition-colors"
          >
            <AppIcon name="play_circle" className="w-[15px] h-[15px]" />
            <span>Replay Live Inspection</span>
          </button>
        )}
        <button
          type="button"
          onClick={onReset}
          className="px-3.5 py-1 rounded-full bg-surface-elevated border border-outline hover:border-outline-strong text-on-surface font-label text-label-sm cursor-pointer transition-colors"
        >
          + New Pond Audit
        </button>
      </div>
    </div>
  );
}

function computeActiveWorkspaceFlags(w: ReturnType<typeof useAuditWorkspace>) {
  const running = w.isLoading || w.isReplaying;
  const inspecting = running && w.inspectionDocs.length > 0;
  const shownFiles = w.activeAudit?.files ?? w.submittedFiles ?? w.uploadedDocs.map((d) => d.name);
  const boundMatch = Boolean(w.activeAudit && w.boundAuditId === w.activeAudit.id);
  const canReplay = boundMatch && !running && w.inspectionDocs.length > 0;
  return { inspecting, shownFiles, canReplay, running };
}

function buildProvenanceFocusTokens(row: FieldProvenance): { searchTerm: string; fallbackTerm?: string } {
  const numMatch = row.value.match(/[0-9]+\.[0-9]+|[0-9]+/);
  if (row.fieldKey.startsWith("doc04.") && row.fieldKey.endsWith(".valueUgKg") && numMatch?.[0]) {
    const firstWord = row.label.split(" ")[0] ?? "";
    return { searchTerm: numMatch[0], fallbackTerm: firstWord || undefined };
  }
  const isoDate = row.value.match(/\d{4}-\d{2}-\d{2}/);
  if (isoDate?.[0]) return { searchTerm: isoDate[0], fallbackTerm: row.label };
  return { searchTerm: row.value.split("|")[0]?.trim() || row.value, fallbackTerm: row.label };
}

function useAuditProvenanceFocus(
  currentAuditId: string | null,
  activeAudit: ReturnType<typeof useAuditWorkspace>["activeAudit"]
) {
  const focusCtx = useEvidenceFocus();
  const [focusState, setFocusState] = useState<{
    auditId: string | null;
    focus: EvidenceFocusRequest | null;
    unlocatableKeys: Set<string>;
  }>({ auditId: null, focus: null, unlocatableKeys: new Set() });
  const focusNonceRef = useRef(0);

  const inspectFocus = focusState.auditId === currentAuditId ? focusState.focus : null;
  const unlocatableKeys =
    focusState.auditId === currentAuditId ? focusState.unlocatableKeys : new Set<string>();

  const clearInspectFocus = useCallback(() => {
    setFocusState((prev) => ({ ...prev, focus: null }));
    focusCtx?.clearFocus();
  }, [focusCtx]);

  const handleViewInDocument = useCallback(
    (row: FieldProvenance) => {
      const tokens = buildProvenanceFocusTokens(row);
      focusNonceRef.current += 1;
      const nextFocus: EvidenceFocusRequest = {
        docSlot: row.docSlot,
        page: row.page,
        searchTerm: tokens.searchTerm,
        fallbackTerm: tokens.fallbackTerm,
        label: `Inspecting: ${row.label}`,
        fieldKey: row.fieldKey,
        nonce: focusNonceRef.current,
      };
      setFocusState((prev) => ({
        auditId: currentAuditId,
        focus: nextFocus,
        unlocatableKeys: prev.auditId === currentAuditId ? prev.unlocatableKeys : new Set(),
      }));
      const findingId = resolveFindingIdForProvenanceRow(row, activeAudit);
      focusCtx?.focusEvidence(findingId, { docSlot: row.docSlot, page: row.page, label: row.label });
    },
    [currentAuditId, focusCtx, activeAudit]
  );

  const handleInspectFocusResult = useCallback(
    (fieldKey: string, located: boolean) => {
      if (!located && currentAuditId) {
        markAuditProvenanceUnlocatable(currentAuditId, fieldKey);
      }
      setFocusState((prev) => {
        const baseSet = prev.auditId === currentAuditId ? new Set(prev.unlocatableKeys) : new Set<string>();
        if (!located) baseSet.add(fieldKey);
        else baseSet.delete(fieldKey);
        return {
          auditId: currentAuditId,
          focus: prev.auditId === currentAuditId ? prev.focus : null,
          unlocatableKeys: baseSet,
        };
      });
    },
    [currentAuditId]
  );

  return {
    focusCtx,
    inspectFocus,
    unlocatableKeys,
    clearInspectFocus,
    handleViewInDocument,
    handleInspectFocusResult,
  };
}

function ActiveWorkspaceContent({ w }: { w: ReturnType<typeof useAuditWorkspace> }) {
  const { inspecting, shownFiles, canReplay, running } = computeActiveWorkspaceFlags(w);
  const currentAuditId = w.activeAudit?.id ?? null;
  const {
    focusCtx,
    inspectFocus,
    unlocatableKeys,
    clearInspectFocus,
    handleViewInDocument,
    handleInspectFocusResult,
  } = useAuditProvenanceFocus(currentAuditId, w.activeAudit);

  const hasFocus = Boolean(inspectFocus) || Boolean(focusCtx?.activeFocus);
  const showInspector = (inspecting || hasFocus) && w.inspectionDocs.length > 0;

  return (
    <div className="flex-1 flex flex-col justify-between">
      <div
        className={`w-full mx-auto px-4 sm:px-gutter-xl pt-gutter-lg pb-gutter-lg flex flex-col gap-gutter-lg transition-[max-width] duration-300 ${
          showInspector ? "max-w-7xl" : "max-w-[960px]"
        }`}
      >
        <ActiveWorkspaceToolbar
          shownFiles={shownFiles}
          canReplay={canReplay}
          onReplay={() => {
            clearInspectFocus();
            w.handleReplayInspection();
          }}
          onReset={() => {
            clearInspectFocus();
            w.handleResetToComposer();
          }}
        />

        {w.errorMsg && (
          <div
            role="alert"
            className="rounded-lg border border-crimson bg-crimson-soft px-4 py-3 text-body-sm text-on-crimson-soft"
          >
            {w.errorMsg}
          </div>
        )}

        {showInspector && (
          <div ref={(el) => focusCtx?.registerInspectorContainer(el)}>
            <LiveDocumentInspector
              docs={w.inspectionDocs}
              auditResult={w.liveAuditDraft ?? w.activeAudit}
              sessionKey={w.inspectionSessionKey}
              isRunning={running}
              inspectFocus={inspectFocus}
              onInspectFocusResult={handleInspectFocusResult}
              onScanComplete={w.handleInspectionScanComplete}
              onCloseReplay={() => {
                clearInspectFocus();
                if (w.isReplaying) w.stopReplay();
              }}
            />
          </div>
        )}

        {w.activeAudit && !w.isLoading && (
          <>
            <AgentTraceAccordion
              steps={w.activeAudit.steps}
              accordionOpen={w.accordionOpen}
              expandedAgentId={w.expandedAgentId}
              onToggleAccordion={() => w.setAccordionOpen((v) => !v)}
              onToggleAgent={(id) => w.setExpandedAgentId((cur) => (cur === id ? null : id))}
            />
            <VerdictPanel
              key={w.activeAudit.id}
              activeAudit={w.activeAudit}
              qmBrief={w.qmBrief}
              fdaContext={w.fdaContext}
              fdaContextOpen={w.fdaContextOpen}
              onToggleFdaContext={() => w.setFdaContextOpen((v) => !v)}
              canInspectInSession={canReplay && w.inspectionDocs.length > 0}
              unlocatableFieldKeys={unlocatableKeys}
              onViewInDocument={handleViewInDocument}
            />
          </>
        )}
      </div>
    </div>
  );
}

function ActiveWorkspaceSection({ w }: { w: ReturnType<typeof useAuditWorkspace> }) {
  const { running } = computeActiveWorkspaceFlags(w);
  return (
    <EvidenceFocusProvider
      isInteractive={!running && w.inspectionDocs.length > 0}
      sessionKey={w.inspectionSessionKey}
    >
      <ActiveWorkspaceContent w={w} />
    </EvidenceFocusProvider>
  );
}

function AuditWorkspaceInner() {
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const w = useAuditWorkspace();

  return (
    <AppShell activeNav="audit" onNewAuditClick={w.handleResetToComposer}>
      {w.mode === "compose" ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 sm:p-gutter-xl">
          <div className="w-full max-w-2xl mx-auto flex flex-col items-center gap-gutter-lg">
            <h1 className="font-display text-[34px] leading-[40px] sm:text-display-lg text-on-surface text-center text-balance">
              {w.greeting}
            </h1>

            <div className="w-full flex flex-col gap-gutter-sm">
              <div className="flex items-center justify-between gap-gutter-sm px-1">
                <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  {w.presentDocKeys.length} of 5 mandatory records verified
                  {w.isClassifying ? " · Classifying files..." : ""}
                </span>
                <button
                  type="button"
                  onClick={() => w.setDocsGuideOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-surface-elevated border border-outline text-on-surface hover:border-outline-strong font-label text-label-sm transition-colors duration-state-change ease-out cursor-pointer"
                >
                  <AppIcon name="help_outline" className="w-[15px] h-[15px] text-on-terracotta-soft" />
                  <span>? Required Docs Guide</span>
                </button>
              </div>

              <DropzoneVault
                uploadInputRef={uploadInputRef}
                folderInputRef={folderInputRef}
                isDragging={w.isDragging}
                isClassifying={w.isClassifying}
                unrecognizedDocs={w.unrecognizedDocs}
                errorMsg={w.errorMsg}
                uploadedDocsCount={w.uploadedDocs.length}
                presentCount={w.presentDocKeys.length}
                missingCount={w.missingDocKeys.length}
                duplicateEphtCount={w.duplicateEphtCount}
                hasDuplicateEpht={w.hasDuplicateEpht}
                canClickRunAudit={w.canClickRunAudit}
                incompleteNotice={w.incompleteNotice}
                onSetDragging={w.setIsDragging}
                onUploadFiles={w.handleUploadFiles}
                onReassignDocType={w.handleReassignDocType}
                onRemoveDoc={w.handleRemoveDoc}
                onRunAuditClick={w.handleRunAuditClick}
              />

              <ReadinessChecklist
                docBySlot={w.docBySlot}
                onPreviewDoc={w.setPreviewDoc}
                onRemoveDoc={w.handleRemoveDoc}
                onReassignDocType={w.handleReassignDocType}
              />
            </div>
          </div>
        </div>
      ) : (
        <ActiveWorkspaceSection w={w} />
      )}

      {w.previewDoc && (
        <DocumentPreviewModal
          previewDoc={w.previewDoc}
          previewObjectUrl={w.previewObjectUrl}
          onClose={() => w.setPreviewDoc(null)}
        />
      )}

      {w.docsGuideOpen && (
        <RequiredDocsGuideModal
          onClose={() => w.setDocsGuideOpen(false)}
          onDismissForever={w.handleDismissGuideForever}
        />
      )}
    </AppShell>
  );
}

/** Pre-harvest document verification workspace backed by 4 specialized compliance agents. */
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
