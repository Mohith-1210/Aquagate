"use client";

import React, { useEffect, useRef, type RefObject } from "react";
import { AppIcon } from "@/components/AppIcon";
import { MANDATORY_DOCS } from "@/lib/extraction/doc-taxonomy";
import type { UploadedDocumentItem } from "@/lib/client/directory-upload";

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Moves initial focus into a modal dialog, traps Tab navigation inside it, supports Escape & backdrop clicks, and restores prior focus on close. */
function useModalFocusTrap(
  dialogRef: RefObject<HTMLDivElement | null>,
  overlayRef: RefObject<HTMLDivElement | null>,
  onClose: () => void
) {
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const dialogEl = dialogRef.current;
    const overlayEl = overlayRef.current;

    if (dialogEl) {
      const focusables = Array.from(dialogEl.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      (focusables[0] ?? dialogEl).focus();
    }

    const onOverlayClick = (e: MouseEvent) => {
      if (e.target === overlayEl) {
        onClose();
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== "Tab" || !dialogEl) return;

      const focusables = Array.from(dialogEl.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      if (focusables.length === 0) {
        e.preventDefault();
        dialogEl.focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!first || !last) return;
      if (e.shiftKey) {
        if (document.activeElement === first || !dialogEl.contains(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last || !dialogEl.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      }
    };

    overlayEl?.addEventListener("click", onOverlayClick);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      overlayEl?.removeEventListener("click", onOverlayClick);
      window.removeEventListener("keydown", onKeyDown);
      if (previousFocus && typeof previousFocus.focus === "function") {
        previousFocus.focus();
      }
    };
  }, [dialogRef, overlayRef, onClose]);
}

/** Accessible document preview modal supporting focus entry, Tab containment, Escape dismissal, and focus restore. */
export function DocumentPreviewModal({
  previewDoc,
  previewObjectUrl,
  onClose,
}: {
  previewDoc: UploadedDocumentItem;
  previewObjectUrl: string | null;
  onClose: () => void;
}) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useModalFocusTrap(dialogRef, overlayRef, onClose);

  return (
    <div
      ref={overlayRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="doc-preview-title"
      className="fixed inset-0 z-50 bg-espresso/45 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-lg bg-surface-elevated border border-outline rounded-xl shadow-lg overflow-hidden focus:outline-none"
      >
        <header className="px-6 py-4 border-b border-outline flex items-start justify-between gap-4">
          <div>
            <p className="font-mono text-mono-sm text-on-terracotta-soft uppercase">
              {MANDATORY_DOCS.find((d) => d.key === previewDoc.docType)?.title ??
                "Uploaded Pre-Harvest Record"}
            </p>
            <h2 id="doc-preview-title" className="font-title text-title-lg text-on-surface mt-0.5">
              {previewDoc.name}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="w-8 h-8 rounded-full hover:bg-surface flex items-center justify-center text-on-surface-variant cursor-pointer"
          >
            <AppIcon name="close" className="w-[18px] h-[18px]" />
          </button>
        </header>

        <div className="p-6 flex flex-col gap-4">
          {previewDoc.kind === "image" && previewObjectUrl && (
            <div className="rounded-lg border border-outline bg-surface p-2 flex justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element -- Client-side blob ObjectURL preview cannot use Next.js Image loader */}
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
                {MANDATORY_DOCS.find((d) => d.key === previewDoc.docType)?.shortLabel ?? "Unrecognized"}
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
            onClick={onClose}
            className="px-4 py-1.5 rounded-full bg-espresso text-on-espresso font-label text-label-sm hover:bg-espresso-hover cursor-pointer"
          >
            Close Preview
          </button>
        </footer>
      </div>
    </div>
  );
}

/** First-visit onboarding dialog summarizing the 5 mandatory pre-harvest documents with full focus management. */
export function RequiredDocsGuideModal({
  onClose,
  onDismissForever,
}: {
  onClose: () => void;
  onDismissForever: () => void;
}) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useModalFocusTrap(dialogRef, overlayRef, onClose);

  return (
    <div
      ref={overlayRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="docs-guide-title"
      className="fixed inset-0 z-50 bg-espresso/45 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-xl bg-surface-elevated border border-outline rounded-xl shadow-lg overflow-hidden focus:outline-none"
      >
        <header className="px-6 py-5 border-b border-outline flex items-start justify-between gap-4">
          <div>
            <p className="font-mono text-mono-sm text-on-terracotta-soft uppercase tracking-wider">
              Pre-Harvest Checklist
            </p>
            <h2 id="docs-guide-title" className="font-headline text-headline-md text-on-surface mt-0.5">
              5 Required Documents for Pre-Harvest Verification
            </h2>
            <p className="font-body text-body-sm text-on-surface-variant mt-1">
              Upload all 5 pond-lot records before harvest so AquaGate can verify residue compliance across
              USA, EU, Japan, and China.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close required documents guide"
            className="w-8 h-8 rounded-full hover:bg-surface flex items-center justify-center text-on-surface-variant cursor-pointer shrink-0"
          >
            <AppIcon name="close" className="w-[18px] h-[18px]" />
          </button>
        </header>

        <ol className="divide-y divide-outline px-6">
          {MANDATORY_DOCS.map((item) => (
            <li key={item.num} className="py-3.5 flex items-baseline gap-4">
              <span className="font-mono text-mono-sm text-on-terracotta-soft shrink-0">{item.num}</span>
              <div className="flex flex-col gap-0.5">
                <span className="font-title text-title-md text-on-surface">{item.shortLabel}</span>
                <span className="font-body text-body-sm text-on-surface-variant">{item.detail}</span>
              </div>
            </li>
          ))}
        </ol>

        <footer className="px-6 py-4 bg-surface border-t border-outline flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="font-label text-label-sm text-on-surface-variant hover:text-on-surface cursor-pointer"
          >
            Dismiss for now
          </button>
          <button
            type="button"
            onClick={onDismissForever}
            className="px-5 py-2 rounded-full bg-espresso text-on-espresso font-label text-label-sm hover:bg-espresso-hover transition-colors cursor-pointer"
          >
            Got it, don&apos;t show again
          </button>
        </footer>
      </div>
    </div>
  );
}
