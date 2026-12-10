# AquaGate System Architecture

## Overview

AquaGate is a four-agent pre-harvest compliance verification pipeline for aquaculture export lots. All compliance math, unit normalization, MRL comparisons, 20-day MPEDA e-PHT date arithmetic, and withdrawal timelines are executed in pure deterministic TypeScript. Gemini (`gemini-2.5-flash`) is restricted strictly to structured JSON extraction and multimodal OCR over raw PDF/image files.

## 4-Agent Verification Pipeline

```mermaid
flowchart LR
    U["5 Mandatory Pre-Harvest Docs\n(01 CAA, 02 Hatchery, 03 Log, 04 Lab, 05 Slip)"] --> G["Security & Completeness Gate\n(magic bytes, PDF guard scan, dup SHA-256, Zod hints, 5/5 slots)"]
    G --> A1["Agent 1: 3-Tier Extractor\nunpdf (10s/2MB/50p, hidden <2pt filter) + Stealth Normalizer + Gemini OCR + Provenance Builder"]
    A1 -->|Doc 04 Unreadable / Ambiguous| E422["HTTP 422 Zero-Fabrication Block"]
    A1 -->|Verified Lot Readings + FieldProvenance| A2["Agent 2: Deterministic Compliance Engine\nIndia CAA 75-Ban + US/EU/JP/CN MRLs + FDA API"]
    A2 --> A3["Agent 3: Integrity & Safe Harvest Calculator\nCross-doc IDs, 20d UTC e-PHT window, withdrawal offset, Confirmation Gate"]
    A3 --> A4["Agent 4: Signed Certificate & SHA-256 Builder\n4-agent audit trace + HMAC-SHA256 code + Page 2 jsPDF Verification Block"]
    A4 --> V["Independent /verify Gate\npdfjs-dist code extract -> POST /api/verify (timingSafeEqual) -> SubtleCrypto source hash match"]
```

## AI vs. Deterministic Responsibility Boundary

| Capability                                    | Executor                                | Determinism & Safeguard                                                                |
| :-------------------------------------------- | :-------------------------------------- | :------------------------------------------------------------------------------------- |
| Slot Classification (`/api/classify`)         | Keyword/header scorer + Gemini          | Optimal 1-to-1 bitmask DP (`O(N * 2^K)`), manual dropdown override                     |
| Text & OCR Extraction (`extraction/`)         | `unpdf` + Gemini 2.5 Flash              | Prompt-injection firewall, digital text-trace checks, HTTP 422 on unextractable Doc 04 |
| CAA 75-Drug Ban & 4-Market MRLs               | Pure TypeScript (`compliance/`)         | Regulatory matrix in `src/data/regulatory-rules.json` + zero-tolerance screening       |
| Unit Conversion (`mg/kg`, `ng/kg` -> `µg/kg`) | Deterministic `analyte-parser.ts`       | Exact `x1000` / `/1000` floating conversion logged in extraction notes                 |
| e-PHT 20-Day & Withdrawal Offsets             | Pure TypeScript (`integrity-engine.ts`) | Calendar day diffs (`UTC`), longest-window safe harvest calculation                    |
| Live FDA Import Refusals (`fda-client.ts`)    | US FDA API + TTL cache + JSON fallback  | `AbortController` timeout + offline `fda-refusals-fallback.json`                       |
| QM Executive Brief & Certificate              | `guidance/` + `report/` (`jsPDF`)       | Dynamically imported client-side PDF + SHA-256 integrity seal                          |

## Domain Module Organization (`src/lib/`)

| Directory             | Domain Responsibility                                                                                                                                                             | Key Entrypoints                                                                                                                                                |
| :-------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/extraction/` | Tier-1 `unpdf` text, regex parsers, Gemini OCR client, trace verifier, dossier reconciler                                                                                         | `pdf-extractor.ts`, `deterministic-parser.ts`, `doc-taxonomy.ts`                                                                                               |
| `src/lib/compliance/` | India CAA 75-drug registry, USA/EU/JP/CN market rules, live FDA client, conflict detector, threshold registry                                                                     | `compliance-engine.ts`, `integrity-engine.ts`, `safe-harvest-calc.ts`, `substance-registry.ts`                                                                 |
| `src/lib/guidance/`   | Quality Manager plain-English findings, split-market routing, PDF highlight queries                                                                                               | `qm-guidance.ts`, `qm-destination-builder.ts`, `qm-hold-guidance.ts`, `doc-highlight-queries.ts`                                                               |
| `src/lib/report/`     | Agent 1–4 trace payload builder, SHA-256 seal, multi-page `jsPDF` certificate sections, Page 2 verification code & theme                                                          | `audit-trace-builder.ts`, `report-pdf.ts`, `report-pdf-banner.ts`, `report-pdf-verification.ts`, `report-pdf-theme.ts`                                         |
| `src/lib/security/`   | Magic-byte & PDF guard scans, CORS guard, HMAC-SHA256 certificate signing, rate limiter, typed Zod env loader, PII-safe structured logger, Zod schemas                            | `security.ts`, `pdf-guards.ts`, `certificate-signing.ts`, `verification-code-parser.ts`, `api-guards.ts`, `env.ts`, `rate-limit.ts`, `logger.ts`, `schemas.ts` |
| `src/lib/client/`     | Browser classification batches, `/api/audit` submitter, on-device PDF code extractor & `SubtleCrypto` source matcher, workspace helpers, directory walker, `localStorage` history | `audit-client.ts`, `verify-client.ts`, `workspace-helpers.ts`, `directory-upload.ts`, `history-storage.ts`                                                     |

## Code Quality Refactoring Summary

Every file under `src/` enforces strict TypeScript (`noUnusedLocals`, `noUnusedParameters`, `noImplicitOverride`, `verbatimModuleSyntax`) and ESLint modularity rules (`complexity <= 15`, `max-params <= 4`, `max-depth <= 3`, `max-lines <= 400` excluding blanks/comments).

| Refactored Module / Function                     | Before Complexity / LOC      | After Refactoring                                                              |
| :----------------------------------------------- | :--------------------------- | :----------------------------------------------------------------------------- |
| `buildQmDestinationAndSteps` (`guidance/`)       | Complexity `176`             | Decomposed into `qm-hold-guidance.ts` + focused market builders (`<= 15`)      |
| `buildQmFindingsContext` (`guidance/`)           | Complexity `162` / `534` LOC | Split into `qm-withdrawal-findings.ts` + small builders (`<= 15`, `< 260` LOC) |
| `evaluateIntegrityAndVerdict` (`compliance/`)    | Complexity `103` / `412` LOC | Extracted `conflict-detector.ts` + verdict assemblers (`<= 15`, `< 390` LOC)   |
| `extractStructuredDossier3Tier` (`extraction/`)  | Complexity `102`             | Split reconcilers into `claim-input-reconciler.ts` + trace helpers (`<= 15`)   |
| `renderPdfResidueAndIntegrityTables` (`report/`) | Complexity `62` / `441` LOC  | Extracted `report-pdf-banner.ts` + row render helpers (`<= 15`, `< 260` LOC)   |
