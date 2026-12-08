import type { Metadata } from "next";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";

/** Route metadata for the India DPDP Act 2023 Privacy Policy page. */
export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "India DPDP Act 2023 transient document processing, automatic PII redaction, and browser-local audit ledger erasure controls.",
};

/** Renders AquaGate's zero-retention privacy and data-handling notice. */
export default function PrivacyPolicyPage() {
  return (
    <AppShell activeNav={null}>
      <article className="max-w-3xl w-full mx-auto px-6 sm:px-gutter-xl py-8 flex flex-col gap-6">
        <header className="border-b border-outline pb-4 flex flex-col gap-1.5">
          <p className="font-mono text-mono-sm text-on-terracotta-soft uppercase tracking-wider">
            India DPDP Act Compliance Notice
          </p>
          <h1 className="font-headline text-[30px] leading-[36px] sm:text-headline-lg text-on-surface">
            Privacy Policy
          </h1>
          <p className="font-body text-[15px] leading-snug text-on-surface-variant">
            Effective Date: December 2026 · Applicable to AquaGate Pre-Harvest Compliance Auditor.
          </p>
        </header>

        <section className="flex flex-col gap-2">
          <h2 className="font-headline text-headline-md text-on-surface">
            1. Digital Personal Data Protection (DPDP) Act Alignment
          </h2>
          <p className="font-body text-[15px] leading-relaxed text-on-surface-variant">
            AquaGate is designed under the data-minimization and purpose-limitation principles of India&apos;s{" "}
            <strong className="text-on-surface">Digital Personal Data Protection (DPDP) Act, 2023</strong>. We
            do not require user accounts, do not sell personal or commercial farm data, and do not embed
            third-party advertising trackers or behavioral cookies.
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="font-headline text-headline-md text-on-surface">
            2. Transient Document Processing &amp; Local Browser Storage
          </h2>
          <p className="font-body text-[15px] leading-relaxed text-on-surface-variant">
            Uploaded pre-harvest documents (CAA Farm ID certificates, hatchery seed records, input logs, MPEDA
            e-PHT lab reports, and harvest batch slips) are processed transiently in server memory solely to
            classify documents and compute export compliance verdicts. AquaGate does not persist uploaded PDFs
            or images on our servers after the API response completes.
          </p>
          <p className="font-body text-[15px] leading-relaxed text-on-surface-variant">
            Completed audit summaries are saved exclusively inside your own browser&apos;s{" "}
            <code className="font-mono text-[13px] bg-surface-elevated px-1.5 py-0.5 rounded border border-outline">
              localStorage
            </code>{" "}
            for your Audit History ledger. When{" "}
            <code className="font-mono text-[13px] bg-surface-elevated px-1.5 py-0.5 rounded border border-outline">
              GEMINI_API_KEY
            </code>{" "}
            is configured, uploaded document payloads are transmitted over TLS to Google Gemini 2.5 Flash
            solely for structured field extraction.
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="font-headline text-headline-md text-on-surface">
            3. Server Logs &amp; Automatic PII Masking
          </h2>
          <p className="font-body text-[15px] leading-relaxed text-on-surface-variant">
            Operational request logs capture only non-identifying metadata (timestamp, route, request UUID,
            status). Automated redaction masks API keys, Bearer tokens, email addresses, 10-digit Indian phone
            numbers, and 12-digit Aadhaar numbers prior to output.
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="font-headline text-headline-md text-on-surface">
            4. Your Right to Backup &amp; Permanent Erasure
          </h2>
          <p className="font-body text-[15px] leading-relaxed text-on-surface-variant">
            You retain complete control over your local compliance archive. On the{" "}
            <Link
              href="/history"
              className="text-on-terracotta-soft underline underline-offset-2 font-medium"
            >
              Audit History
            </Link>{" "}
            page, you can export your full ledger as JSON or CSV at any time, soft-delete and restore
            individual audits, or click <strong className="text-on-surface">Erase All Local Data</strong> to
            permanently wipe all stored records from your browser.
          </p>
        </section>
      </article>
    </AppShell>
  );
}
