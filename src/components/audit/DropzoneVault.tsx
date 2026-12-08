"use client";

import { useEffect, useRef, type RefObject } from "react";
import { AppIcon } from "@/components/AppIcon";
import { MANDATORY_DOCS } from "@/lib/extraction/doc-taxonomy";
import {
  CATEGORY_OVERRIDE_OPTIONS,
  extractFilesFromDataTransfer,
  type UploadedDocumentItem,
} from "@/lib/client/directory-upload";
import type { ClassifiedDocType, IncompleteDossierResponse, MandatoryDocKey } from "@/types/audit";

/** Dropzone & Camera Scanner Vault card including inline incomplete-dossier refusal banners. */
export function DropzoneVault({
  uploadInputRef,
  folderInputRef,
  isDragging,
  isClassifying,
  unrecognizedDocs,
  errorMsg,
  uploadedDocsCount,
  presentCount,
  missingCount,
  duplicateEphtCount,
  hasDuplicateEpht,
  canClickRunAudit,
  incompleteNotice,
  onSetDragging,
  onUploadFiles,
  onReassignDocType,
  onRemoveDoc,
  onRunAuditClick,
}: {
  uploadInputRef: RefObject<HTMLInputElement | null>;
  folderInputRef: RefObject<HTMLInputElement | null>;
  isDragging: boolean;
  isClassifying: boolean;
  unrecognizedDocs: UploadedDocumentItem[];
  errorMsg: string | null;
  uploadedDocsCount: number;
  presentCount: number;
  missingCount: number;
  duplicateEphtCount: number;
  hasDuplicateEpht: boolean;
  canClickRunAudit: boolean;
  incompleteNotice: IncompleteDossierResponse | null;
  onSetDragging: (dragging: boolean) => void;
  onUploadFiles: (input: FileList | File[] | Promise<File[]> | null) => void;
  onReassignDocType: (id: string, nextDocType: ClassifiedDocType) => void;
  onRemoveDoc: (id: string) => void;
  onRunAuditClick: () => void;
}) {
  const dropZoneRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = dropZoneRef.current;
    if (!el) return;

    const handleDragEnter = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      onSetDragging(true);
    };
    const handleDragOver = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      onSetDragging(true);
    };
    const handleDragLeave = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      onSetDragging(false);
    };
    const handleDrop = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      onSetDragging(false);
      if (e.dataTransfer) {
        onUploadFiles(extractFilesFromDataTransfer(e.dataTransfer));
      }
    };

    el.addEventListener("dragenter", handleDragEnter);
    el.addEventListener("dragover", handleDragOver);
    el.addEventListener("dragleave", handleDragLeave);
    el.addEventListener("drop", handleDrop);
    return () => {
      el.removeEventListener("dragenter", handleDragEnter);
      el.removeEventListener("dragover", handleDragOver);
      el.removeEventListener("dragleave", handleDragLeave);
      el.removeEventListener("drop", handleDrop);
    };
  }, [onSetDragging, onUploadFiles]);

  return (
    <>
      <section
        aria-label="Document Dropzone and Camera Scanner Vault"
        className="w-full bg-surface-elevated border border-outline rounded-xl p-gutter-lg flex flex-col gap-gutter-md shadow-sm"
      >
        <div
          ref={dropZoneRef}
          className={`rounded-xl border-2 border-dashed px-5 py-7 flex flex-col items-center justify-center text-center gap-gutter-md transition-colors duration-state-change ease-out ${
            isDragging
              ? "border-terracotta bg-terracotta-soft/35"
              : "border-outline-strong bg-surface/75 hover:border-espresso/45"
          }`}
        >
          <div className="w-11 h-11 rounded-full bg-surface-elevated border border-outline flex items-center justify-center text-on-terracotta-soft">
            <AppIcon
              name={isClassifying ? "progress_activity" : "upload_file"}
              className={`w-6 h-6 ${isClassifying ? "animate-spin" : ""}`}
            />
          </div>

          <div className="flex flex-col gap-1 max-w-md">
            <p className="font-title text-title-lg text-on-surface">
              Drag &amp; drop pond certificates, lab PDFs, or an entire folder here
            </p>
            <p className="font-body text-body-sm text-on-surface-variant">
              Uploaded files are auto-classified 1-to-1 into the 5 mandatory pre-harvest slots below (`.pdf`,
              `.png`, `.jpg`, `.jpeg`).
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-gutter-sm">
            <label className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-espresso text-on-espresso hover:bg-espresso-hover font-label text-label-lg transition-colors duration-state-change ease-out cursor-pointer focus-within:outline-2 focus-within:outline-[#D95D39] focus-within:outline-offset-2">
              <AppIcon name="folder_open" className="w-[18px] h-[18px]" />
              <span>Upload PDFs / Images</span>
              <input
                ref={uploadInputRef}
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                className="sr-only"
                onChange={(e) => {
                  onUploadFiles(e.target.files);
                  e.currentTarget.value = "";
                }}
              />
            </label>

            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-surface-elevated border border-outline-strong text-espresso hover:bg-surface-subtle font-label text-label-lg transition-colors duration-state-change ease-out cursor-pointer"
            >
              <AppIcon name="drive_folder_upload" className="w-[18px] h-[18px] text-on-terracotta-soft" />
              <span>Upload Folder</span>
            </button>
            <input
              ref={folderInputRef}
              type="file"
              multiple
              {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
              className="hidden"
              onChange={(e) => {
                onUploadFiles(e.target.files);
                e.currentTarget.value = "";
              }}
            />

            <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-surface-elevated border-2 border-espresso text-espresso hover:bg-surface-subtle font-label text-label-lg transition-colors duration-state-change ease-out cursor-pointer focus-within:outline-2 focus-within:outline-[#D95D39] focus-within:outline-offset-2">
              <AppIcon name="photo_camera" className="w-[18px] h-[18px] text-on-terracotta-soft" />
              <span>Scan with Camera</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                onChange={(e) => {
                  onUploadFiles(e.target.files);
                  e.currentTarget.value = "";
                }}
              />
            </label>
          </div>
        </div>

        {unrecognizedDocs.length > 0 && (
          <div className="flex flex-col gap-2">
            {unrecognizedDocs.map((item) => (
              <div
                key={item.id}
                role="alert"
                className="rounded-lg border border-ochre/65 bg-ochre-soft/75 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AppIcon name="warning" className="w-[17px] h-[17px] text-ochre shrink-0" />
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
                    onChange={(e) => onReassignDocType(item.id, e.target.value as ClassifiedDocType)}
                    className="min-h-6 px-2 py-0.5 rounded-full bg-surface-elevated border border-ochre/60 font-label text-[11px] text-on-surface cursor-pointer"
                  >
                    <option value="unrecognized">Assign slot…</option>
                    {CATEGORY_OVERRIDE_OPTIONS.map((opt: { key: MandatoryDocKey; label: string }) => (
                      <option key={opt.key} value={opt.key}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => onRemoveDoc(item.id)}
                    aria-label={`Remove ${item.name}`}
                    className="min-w-6 min-h-6 inline-flex items-center justify-center text-on-ochre-soft hover:text-espresso p-1 cursor-pointer rounded"
                  >
                    <AppIcon name="close" className="w-4 h-4" />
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

        <div className="flex flex-wrap items-center justify-between gap-gutter-sm pt-gutter-sm border-t border-outline">
          <span
            className={`font-body text-body-sm ${hasDuplicateEpht ? "font-semibold text-on-crimson-soft" : "text-on-surface-variant"}`}
          >
            {uploadedDocsCount === 0
              ? "Upload all 5 required pre-harvest documents to begin audit"
              : hasDuplicateEpht
                ? `Only 1 Doc 04 (MPEDA e-PHT Lab Report) allowed (${duplicateEphtCount} attached) — remove extra Doc 04 file to run audit.`
                : missingCount === 0
                  ? "All 5 mandatory documents verified — ready for 4-agent export gate."
                  : `${presentCount} of 5 mandatory documents attached (${missingCount} missing).`}
          </span>

          <button
            type="button"
            disabled={!canClickRunAudit}
            onClick={onRunAuditClick}
            title={
              hasDuplicateEpht
                ? "Remove duplicate Doc 04 files (only 1 MPEDA e-PHT report allowed)"
                : uploadedDocsCount === 0
                  ? "Upload all 5 required pre-harvest documents to begin audit"
                  : "Run 4-agent pre-harvest compliance audit"
            }
            className={
              canClickRunAudit
                ? "inline-flex items-center justify-center gap-1.5 px-6 py-2.5 rounded-full bg-espresso text-on-espresso hover:bg-espresso-hover ring-1 ring-terracotta/30 transition-colors duration-state-change ease-out cursor-pointer"
                : "inline-flex items-center justify-center gap-1.5 px-6 py-2.5 rounded-full bg-surface-subtle border border-outline text-on-surface-variant opacity-60 cursor-not-allowed"
            }
          >
            <span className="font-label text-label-lg">Run Audit ↑</span>
          </button>
        </div>
      </section>

      {incompleteNotice && (
        <section
          role="alert"
          aria-live="polite"
          className="w-full rounded-xl border-2 border-crimson/70 bg-crimson-soft/85 p-gutter-md flex flex-col gap-3"
        >
          <div className="flex items-start gap-2.5">
            <AppIcon name="gpp_bad" className="w-5 h-5 text-crimson mt-0.5 shrink-0" />
            <div className="flex flex-col gap-1">
              <h2 className="font-title text-title-md text-on-crimson-soft">{incompleteNotice.message}</h2>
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
    </>
  );
}
