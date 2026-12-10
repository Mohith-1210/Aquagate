"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { AppIcon } from "@/components/AppIcon";
import { matchSourceDocumentsAgainstHashes, type SourceDocumentCheckRow } from "@/lib/client/verify-client";

interface VerifySourceDocsSectionProps {
  documentSha256: string[];
}

function getRowBadgeProps(status: SourceDocumentCheckRow["status"]) {
  if (status === "MATCH") {
    return {
      icon: "check_circle" as const,
      label: "MATCH",
      cls: "bg-sage-soft text-sage border-sage/30",
    };
  }
  if (status === "DIFFERENT") {
    return {
      icon: "error" as const,
      label: "DIFFERENT",
      cls: "bg-crimson-soft text-crimson border-crimson/30",
    };
  }
  return {
    icon: "schedule" as const,
    label: "MISSING",
    cls: "bg-surface-muted text-ink-muted border-sand",
  };
}

/**
 * Step 2 panel on `/verify` (visible strictly for VALID certificates): computes SHA-256 digests
 * locally in the browser using `SubtleCrypto` without uploading files to any server.
 */
export function VerifySourceDocsSection({ documentSha256 }: VerifySourceDocsSectionProps) {
  const [rows, setRows] = useState<SourceDocumentCheckRow[] | null>(null);
  const [hashing, setHashing] = useState(false);
  const dropRef = useRef<HTMLDivElement | null>(null);
  const hashOpRef = useRef(0);

  const handleFiles = useCallback(
    async (fileList: FileList | null) => {
      const files = fileList ? Array.from(fileList).slice(0, 5) : [];
      if (files.length === 0) return;
      const opId = ++hashOpRef.current;
      setHashing(true);
      try {
        const checked = await matchSourceDocumentsAgainstHashes(files, documentSha256);
        if (opId !== hashOpRef.current) return;
        setRows(checked);
      } finally {
        if (opId === hashOpRef.current) {
          setHashing(false);
        }
      }
    },
    [documentSha256]
  );

  useEffect(() => {
    const el = dropRef.current;
    if (!el) return;
    const onDragOver = (e: globalThis.DragEvent) => e.preventDefault();
    const onDrop = (e: globalThis.DragEvent) => {
      e.preventDefault();
      void handleFiles(e.dataTransfer?.files ?? null);
    };
    el.addEventListener("dragover", onDragOver);
    el.addEventListener("drop", onDrop);
    return () => {
      el.removeEventListener("dragover", onDragOver);
      el.removeEventListener("drop", onDrop);
    };
  }, [handleFiles]);

  const onInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    void handleFiles(e.target.files);
    e.target.value = "";
  };

  const matchedCount = rows ? rows.filter((r) => r.status === "MATCH").length : 0;

  return (
    <section
      aria-labelledby="source-doc-check-heading"
      className="bg-surface-card border border-sand rounded-lg p-gutter-lg shadow-xs flex flex-col gap-gutter-md"
    >
      <div className="flex flex-col gap-1">
        <h2 id="source-doc-check-heading" className="font-display text-headline-sm text-ink">
          Step 2 (Optional): Check Source Documents In-Browser
        </h2>
        <p className="font-body text-body-sm text-ink-muted">
          Drop the 5 original uploaded PDFs or scans to verify each SHA-256 digest matches this certificate.
          Files stay in browser memory (`SubtleCrypto`) and are never uploaded.
        </p>
      </div>

      <div
        ref={dropRef}
        className="border-2 border-dashed border-sand rounded-md p-gutter-md bg-surface/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
      >
        <div className="flex items-center gap-3">
          <AppIcon name="upload_file" className="w-5 h-5 text-terracotta shrink-0" />
          <p className="font-body text-body-sm text-ink">
            {hashing ? "Computing SHA-256 digests..." : "Drag and drop up to 5 original source files"}
          </p>
        </div>
        <label
          htmlFor="verify-source-files-input"
          className="inline-flex items-center justify-center min-h-[40px] px-4 py-2 rounded-full bg-espresso text-on-espresso font-label text-label-md cursor-pointer hover:bg-espresso-hover transition-colors focus-within:outline-2 focus-within:outline-[#D95D39]"
        >
          <span>Choose Source Files</span>
          <input
            id="verify-source-files-input"
            type="file"
            multiple
            accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
            onChange={onInputChange}
            className="sr-only"
          />
        </label>
      </div>

      {rows && (
        <div className="flex flex-col gap-3">
          <p aria-live="polite" className="font-label text-label-md text-ink">
            Source Verification Summary: {matchedCount} / 5 source documents MATCH
          </p>
          <div className="overflow-x-auto border border-sand rounded-md">
            <table className="w-full text-left border-collapse">
              <thead className="bg-surface-muted border-b border-sand">
                <tr>
                  <th scope="col" className="py-2.5 px-3 font-label text-label-sm text-ink">
                    Slot
                  </th>
                  <th scope="col" className="py-2.5 px-3 font-label text-label-sm text-ink">
                    Dropped File
                  </th>
                  <th scope="col" className="py-2.5 px-3 font-label text-label-sm text-ink">
                    Signed SHA-256
                  </th>
                  <th scope="col" className="py-2.5 px-3 font-label text-label-sm text-ink">
                    Computed SHA-256
                  </th>
                  <th scope="col" className="py-2.5 px-3 font-label text-label-sm text-ink">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sand bg-surface-card">
                {rows.map((row) => {
                  const badge = getRowBadgeProps(row.status);
                  return (
                    <tr key={row.slotNum}>
                      <td className="py-2.5 px-3 font-body text-body-sm text-ink">
                        <span className="font-mono text-mono-sm text-ink-muted mr-1.5">{row.slotNum}</span>
                        {row.slotLabel}
                      </td>
                      <td className="py-2.5 px-3 font-body text-body-sm text-ink">{row.fileName ?? "—"}</td>
                      <td className="py-2.5 px-3 font-mono text-mono-sm text-ink-muted">
                        {row.expectedSha256.slice(0, 12)}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-mono-sm text-ink-muted">
                        {row.actualSha256 ? row.actualSha256.slice(0, 12) : "—"}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-label text-label-sm ${badge.cls}`}
                        >
                          <AppIcon name={badge.icon} className="w-3.5 h-3.5 shrink-0" />
                          <span>{badge.label}</span>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
