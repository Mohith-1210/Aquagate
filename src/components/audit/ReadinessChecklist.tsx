"use client";

import React from "react";
import { AppIcon } from "@/components/AppIcon";
import { MANDATORY_DOCS } from "@/lib/extraction/doc-taxonomy";
import { CATEGORY_OVERRIDE_OPTIONS, type UploadedDocumentItem } from "@/lib/client/directory-upload";
import type { ClassifiedDocType, MandatoryDocKey } from "@/types/audit";

/** 5-slot mandatory compliance dossier checklist with file preview, removal, and slot override controls. */
export function ReadinessChecklist({
  docBySlot,
  onPreviewDoc,
  onRemoveDoc,
  onReassignDocType,
}: {
  docBySlot: Map<MandatoryDocKey, UploadedDocumentItem[]>;
  onPreviewDoc: (item: UploadedDocumentItem) => void;
  onRemoveDoc: (id: string) => void;
  onReassignDocType: (id: string, nextDocType: ClassifiedDocType) => void;
}) {
  return (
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
              <AppIcon
                name={isAttached ? "check_box" : "check_box_outline_blank"}
                className={`w-[18px] h-[18px] shrink-0 ${
                  isAttached ? "text-sage" : "text-on-surface-variant/60"
                }`}
              />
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
                  <div key={item.id} className="inline-flex items-center gap-1">
                    <div className="inline-flex items-center rounded-full bg-surface-elevated border border-sage/50 text-on-surface">
                      <button
                        type="button"
                        onClick={() => onPreviewDoc(item)}
                        title="Click to preview uploaded file"
                        className="min-h-6 inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 font-mono text-[11px] hover:underline cursor-pointer rounded-l-full"
                      >
                        <AppIcon
                          name={item.kind === "image" ? "image" : "description"}
                          className="w-[13px] h-[13px] text-sage"
                        />
                        <span className="max-w-[165px] truncate">{item.name}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveDoc(item.id)}
                        aria-label={`Remove ${item.name}`}
                        className="min-w-6 min-h-6 inline-flex items-center justify-center px-1.5 text-on-surface-variant hover:text-crimson cursor-pointer rounded-r-full"
                      >
                        <AppIcon name="close" className="w-[13px] h-[13px]" />
                      </button>
                    </div>

                    <select
                      aria-label={`Category for ${item.name}`}
                      value={item.docType}
                      onChange={(e) => onReassignDocType(item.id, e.target.value as ClassifiedDocType)}
                      title="Re-assign document slot"
                      className="min-h-6 px-2 py-0.5 rounded-full bg-surface border border-outline hover:border-outline-strong font-label text-[11px] text-on-surface-variant hover:text-on-surface cursor-pointer"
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
                <span className="font-mono text-[11px] text-on-surface-variant">Missing</span>
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}
