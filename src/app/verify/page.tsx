"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { AppIcon } from "@/components/AppIcon";
import { AppShell } from "@/components/AppShell";
import { VerifySourceDocsSection } from "@/components/verify/VerifySourceDocsSection";
import { extractVerificationCodeFromPdfFile } from "@/lib/client/verify-client";
import { extractVerificationCodeFromText } from "@/lib/security/verification-code-parser";
import type { CertificateVerificationResponse } from "@/types/audit";

const STATUS_META = {
  VALID: {
    icon: "verified" as const,
    heading: "VALID CERTIFICATE",
    detail:
      "Signature matches. This certificate was issued by this AquaGate deployment and has not been altered.",
    bannerCls: "bg-sage-soft border-sage/40 text-sage",
  },
  TAMPERED: {
    icon: "gpp_bad" as const,
    heading: "TAMPERED — SIGNATURE MISMATCH",
    detail:
      "Signature check failed. This certificate payload or verification code has been altered or signed with a different key.",
    bannerCls: "bg-crimson-soft border-crimson/40 text-crimson",
  },
  UNSIGNED_SERVER: {
    icon: "warning" as const,
    heading: "UNSIGNED SERVER DEPLOYMENT",
    detail:
      "This AquaGate server has no signing key configured, so cryptographic authenticity cannot be established here.",
    bannerCls: "bg-ochre-soft border-ochre/40 text-ochre",
  },
  MALFORMED: {
    icon: "error" as const,
    heading: "MALFORMED VERIFICATION CODE",
    detail: "No AquaGate verification code found (or code format is invalid).",
    bannerCls: "bg-crimson-soft border-crimson/40 text-crimson",
  },
} as const;

export default function VerifyCertificatePage() {
  const [rawCodeInput, setRawCodeInput] = useState("");
  const [uploadedPdfName, setUploadedPdfName] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [result, setResult] = useState<CertificateVerificationResponse | null>(null);
  const certDropRef = useRef<HTMLDivElement | null>(null);
  const verifyOpRef = useRef(0);

  const submitCodeForVerification = useCallback(async (rawOrDelimited: string, activeOpId?: number) => {
    const opId = activeOpId ?? ++verifyOpRef.current;
    setRequestError(null);
    const extracted = extractVerificationCodeFromText(rawOrDelimited);
    if (!extracted) {
      if (opId === verifyOpRef.current) {
        setResult({ status: "MALFORMED" });
        setSubmitting(false);
      }
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: extracted }),
      });
      if (opId !== verifyOpRef.current) return;
      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
        if (opId !== verifyOpRef.current) return;
        setRequestError(errBody?.error ?? "Verification service returned an error. Please retry.");
        setResult(null);
        return;
      }
      const data = (await res.json()) as CertificateVerificationResponse;
      if (opId !== verifyOpRef.current) return;
      setResult(data);
    } catch {
      if (opId === verifyOpRef.current) {
        setRequestError("Unable to reach verification endpoint. Check network connectivity.");
        setResult(null);
      }
    } finally {
      if (opId === verifyOpRef.current) {
        setSubmitting(false);
      }
    }
  }, []);

  const handleCertificatePdf = useCallback(
    async (file: File) => {
      const opId = ++verifyOpRef.current;
      setRequestError(null);
      setUploadedPdfName(file.name);
      setSubmitting(true);
      try {
        const extracted = await extractVerificationCodeFromPdfFile(file);
        if (opId !== verifyOpRef.current) return;
        if (!extracted) {
          setRawCodeInput("");
          setResult({ status: "MALFORMED" });
          return;
        }
        setRawCodeInput(extracted);
        await submitCodeForVerification(extracted, opId);
      } catch {
        if (opId === verifyOpRef.current) {
          setResult({ status: "MALFORMED" });
        }
      } finally {
        if (opId === verifyOpRef.current) {
          setSubmitting(false);
        }
      }
    },
    [submitCodeForVerification]
  );

  useEffect(() => {
    const el = certDropRef.current;
    if (!el) return;
    const onDragOver = (e: globalThis.DragEvent) => e.preventDefault();
    const onDrop = (e: globalThis.DragEvent) => {
      e.preventDefault();
      const first = e.dataTransfer?.files.item(0);
      if (first) void handleCertificatePdf(first);
    };
    el.addEventListener("dragover", onDragOver);
    el.addEventListener("drop", onDrop);
    return () => {
      el.removeEventListener("dragover", onDragOver);
      el.removeEventListener("drop", onDrop);
    };
  }, [handleCertificatePdf]);

  const onFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    const first = e.target.files?.item(0);
    if (first) void handleCertificatePdf(first);
    e.target.value = "";
  };

  const onFormSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void submitCodeForVerification(rawCodeInput);
  };

  const meta = result ? STATUS_META[result.status] : null;

  return (
    <AppShell activeNav="verify">
      <div className="max-w-4xl w-full mx-auto px-gutter-md py-gutter-xl flex flex-col gap-gutter-lg">
        <header className="flex flex-col gap-1.5">
          <p className="font-mono text-mono-sm uppercase tracking-wider text-ink-muted">
            HMAC-SHA256 Certificate Authenticity Gate
          </p>
          <h1 className="font-display text-display-sm text-ink">Verify Compliance Certificate</h1>
          <p className="font-body text-body-md text-ink-muted">
            Upload a downloaded AquaGate Compliance Certificate PDF or paste its verification code to check
            whether it matches an unaltered server signature.
          </p>
        </header>

        <section
          aria-labelledby="step1-verify-heading"
          className="bg-surface-card border border-sand rounded-lg p-gutter-lg shadow-xs flex flex-col gap-gutter-md"
        >
          <h2 id="step1-verify-heading" className="font-display text-headline-sm text-ink">
            Step 1: Drop Certificate PDF or Paste Verification Code
          </h2>

          <div
            ref={certDropRef}
            className="border-2 border-dashed border-sand rounded-md p-gutter-md bg-surface/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3">
              <AppIcon name="picture_as_pdf" className="w-5 h-5 text-terracotta shrink-0" />
              <div className="flex flex-col">
                <span className="font-body text-body-sm text-ink">
                  {uploadedPdfName
                    ? `Selected PDF: ${uploadedPdfName}`
                    : "Drop downloaded AquaGate Certificate PDF here"}
                </span>
                <span className="font-body text-body-xs text-ink-muted">
                  Extracted locally via pdfjs-dist; only the code string is verified with the server.
                </span>
              </div>
            </div>
            <label
              htmlFor="verify-cert-pdf-input"
              className="inline-flex items-center justify-center min-h-[40px] px-4 py-2 rounded-full bg-terracotta text-on-terracotta font-label text-label-md cursor-pointer hover:opacity-95 transition-opacity focus-within:outline-2 focus-within:outline-[#261A14]"
            >
              <span>Select Certificate PDF</span>
              <input
                id="verify-cert-pdf-input"
                type="file"
                accept=".pdf,application/pdf"
                onChange={onFileInput}
                className="sr-only"
              />
            </label>
          </div>

          <form onSubmit={onFormSubmit} className="flex flex-col gap-3">
            <label htmlFor="verify-code-textarea" className="font-label text-label-md text-ink">
              Verification Code (or BEGIN/END delimited block)
            </label>
            <textarea
              id="verify-code-textarea"
              rows={4}
              value={rawCodeInput}
              onChange={(e) => setRawCodeInput(e.target.value)}
              placeholder="Paste -----BEGIN AQUAGATE VERIFICATION CODE----- ... -----END AQUAGATE VERIFICATION CODE----- or payload.signature"
              className="w-full rounded-md border border-sand bg-surface p-3 font-mono text-mono-sm text-ink focus-visible:outline-2 focus-visible:outline-[#D95D39]"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="font-body text-body-xs text-ink-muted max-w-xl">
                Cryptographic signature covers the audit verdict, analyte values, and 5 source document
                hashes. Manual Quality Manager sign-off names and visual confirmations are advisory records
                not covered by HMAC.
              </p>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 min-h-[40px] px-5 py-2 rounded-full bg-espresso text-on-espresso font-label text-label-md hover:bg-espresso-hover disabled:opacity-60 transition-colors focus-visible:outline-2 focus-visible:outline-[#D95D39]"
              >
                <AppIcon name="verified" className="w-4 h-4 shrink-0" />
                <span>{submitting ? "Verifying..." : "Verify Code"}</span>
              </button>
            </div>
          </form>

          {requestError && (
            <div
              role="alert"
              className="rounded-md border border-crimson/40 bg-crimson-soft p-3 text-crimson"
            >
              <p className="font-body text-body-sm">{requestError}</p>
            </div>
          )}

          <div aria-live="polite">
            {result && meta && (
              <div className={`rounded-md border p-4 flex flex-col gap-2 ${meta.bannerCls}`}>
                <div className="flex items-center gap-2.5">
                  <AppIcon name={meta.icon} className="w-5 h-5 shrink-0" />
                  <h3 className="font-display text-headline-sm">{meta.heading}</h3>
                </div>
                <p className="font-body text-body-sm text-ink">{meta.detail}</p>
                {result.status === "VALID" && result.summary && (
                  <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-sage/20 font-body text-body-sm text-ink">
                    <div>
                      <dt className="font-label text-label-sm text-ink-muted">Lot ID</dt>
                      <dd className="font-mono text-mono-sm">{result.summary.lotId}</dd>
                    </div>
                    <div>
                      <dt className="font-label text-label-sm text-ink-muted">Signed Verdict</dt>
                      <dd className="font-semibold">{result.summary.verdict}</dd>
                    </div>
                    <div>
                      <dt className="font-label text-label-sm text-ink-muted">Issued At (UTC)</dt>
                      <dd className="font-mono text-mono-sm">{result.summary.issuedAt}</dd>
                    </div>
                  </dl>
                )}
              </div>
            )}
          </div>
        </section>

        {result?.status === "VALID" && result.summary && (
          <VerifySourceDocsSection
            key={result.summary.documentSha256.join(":")}
            documentSha256={result.summary.documentSha256}
          />
        )}
      </div>
    </AppShell>
  );
}
