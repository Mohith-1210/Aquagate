import type { Metadata } from "next";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";

/** Route metadata for the Terms of Service & statutory decision-support notice. */
export const metadata: Metadata = {
  title: "Terms of Service",
  description:
    "Decision-support boundary, mandatory 5-document pre-harvest verification terms, and Quality Manager statutory authority notice.",
};

/** Renders AquaGate's regulatory decision-support terms and Quality Manager authority notice. */
export default function TermsOfServicePage() {
  return (
    <AppShell activeNav={null}>
      <article className="max-w-3xl w-full mx-auto px-6 sm:px-gutter-xl py-8 flex flex-col gap-6">
        <header className="border-b border-outline pb-4 flex flex-col gap-1.5">
          <p className="font-mono text-mono-sm text-on-terracotta-soft uppercase tracking-wider">
            Regulatory Decision-Support Terms
          </p>
          <h1 className="font-headline text-[30px] leading-[36px] sm:text-headline-lg text-on-surface">
            Terms of Service
          </h1>
          <p className="font-body text-[15px] leading-snug text-on-surface-variant">
            Effective Date: December 2026 · Governing Law: India.
          </p>
        </header>

        <section className="flex flex-col gap-2">
          <h2 className="font-headline text-headline-md text-on-surface">
            1. Decision-Support Tool Only (Not Statutory Certification)
          </h2>
          <p className="font-body text-[15px] leading-relaxed text-on-surface-variant">
            AquaGate is an operational pre-harvest compliance{" "}
            <strong className="text-on-surface">decision-support system</strong> designed to assist seafood
            export Quality Managers in cross-checking pond dossiers against published regulatory thresholds.
            AquaGate does not issue official government clearance and{" "}
            <strong className="text-on-surface">
              does not replace statutory certification or laboratory testing by MPEDA, EIC, CAA, SHAPHARI, US
              FDA, EFSA, Japan MHLW, or China GACC
            </strong>
            .
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="font-headline text-headline-md text-on-surface">
            2. Mandatory 5-Document Completeness &amp; Human Review
          </h2>
          <p className="font-body text-[15px] leading-relaxed text-on-surface-variant">
            Export verdicts require all five mandatory pre-harvest records (CAA Farm ID Certificate, Hatchery
            Seed Certificate, Farm Input &amp; Medicine Log, MPEDA e-PHT Lab Test Report, and Harvest Batch
            Slip). Quality Managers remain responsible for verifying physical sample chain-of-custody,
            original stamped laboratory certificates, and current destination port alerts prior to harvest or
            container dispatch.
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="font-headline text-headline-md text-on-surface">
            3. Acceptable Use &amp; Rate Limits
          </h2>
          <p className="font-body text-[15px] leading-relaxed text-on-surface-variant">
            You agree to upload only valid PDF, PNG, or JPEG aquaculture records (up to 10 MB per file, 5
            files per request) that you are authorized to inspect. Automated scraping, credential probing, or
            bypassing API rate and daily quota limits is prohibited.
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="font-headline text-headline-md text-on-surface">
            4. Limitation of Liability &amp; Regulatory Updates
          </h2>
          <p className="font-body text-[15px] leading-relaxed text-on-surface-variant">
            Importing-country MRLs, RPAs, and border inspection orders change periodically. Reference our{" "}
            <Link
              href="/guidelines"
              className="text-on-terracotta-soft underline underline-offset-2 font-medium"
            >
              Country Guidelines
            </Link>{" "}
            and official gazette notifications before shipping. AquaGate is provided &ldquo;as is&rdquo;
            without warranty of uninterrupted availability or border admission.
          </p>
        </section>
      </article>
    </AppShell>
  );
}
