# AquaGate — Autonomous Pre-Harvest Antibiotic-Residue & Export-Lot Compliance Gate

[![CI](https://github.com/Mohith-1210/Aquagate/actions/workflows/ci.yml/badge.svg)](https://github.com/Mohith-1210/Aquagate/actions/workflows/ci.yml)
[![CodeQL](https://github.com/Mohith-1210/Aquagate/actions/workflows/codeql.yml/badge.svg)](https://github.com/Mohith-1210/Aquagate/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-warm.svg)](./LICENSE)

Pre-harvest seafood export compliance gate verifying mandatory 5-document farm dossiers against India CAA 75-drug bans, 20-day MPEDA e-PHT windows, and USA/EU/Japan/China MRLs before harvest nets enter the pond.

- **Live Deployment:** [https://aquagate-drab.vercel.app/](https://aquagate-drab.vercel.app/)
- **Google Technologies Used:** **Google Gemini 2.5 Flash** (`@google/genai` multimodal OCR and structured JSON extraction for scanned lab/input records) alongside **Next.js App Router** deployed on **Vercel**.
- **Event:** PromptWars × NARAYANA 2026 · **Persona:** Seafood Export Quality Managers

![AquaGate EXPORT BLOCKED Compliance Verdict](./docs/screenshots/verdict-blocked-desktop.png)

---

## Chosen Vertical

**Agentic AI and Automation**

AquaGate coordinates four specialized compliance agents over a single uploaded pond-lot dossier to convert raw pre-harvest regulatory PDFs and mobile scans into an auditable export routing decision before harvest nets enter the pond.

---

## Approach and Logic

Indian coastal shrimp exporters (**Andhra Pradesh, Odisha, Tamil Nadu, Gujarat, and West Bengal**) incur recurring border losses because prohibited veterinary residues, unverified withdrawal intervals, or expired laboratory certificates are detected **after** harvesting and reefer dispatch:

- **35 Rejected Consignments (547.54 MT) in 2025–2026:** Direct border rejection losses totaled **₹39.90 Crore** (**~₹1.14 Cr** average per container loss reported in Lok Sabha Q.2565), compounded by port destruction, cold-chain detention, and emergency laboratory charges.
- **Annual Farm Paperwork Misses Pond-Lot Contamination:** Historical US FDA enforcement data shows **73% of US FDA Import Refusals** occurred on facilities holding active annual BAP certifications—demonstrating that annual facility audits cannot catch pond-level inputs applied days before netting.
- **Single-Hit Import Alerts:** One positive container risks **US FDA DWPE** Red List placement (`IA 16-124 / 16-127 / 16-129`), **EU Reg. (EU) 2023/411** (50% border sampling) & **Reg. (EU) 2019/1871** RPAs, **Japan MHLW Article 26** 100% Inspection Orders, and **China GACC Decree 248/249** CIFER code holds.
- **June 3, 2026 India CAA 75-Antimicrobial Ban & MPEDA SHAPHARI 20-Day Window:** Coastal Aquaculture Authority Orders **S.O. 1158(E), S.O. 1981(E) & S.O. 4338(E)** prohibit 75 antimicrobials across hatcheries and farms, alongside **MPEDA SHAPHARI's mandatory 20-day e-PHT lab validity limit** and `ceil(√N) + 1` container sampling mandate.

### Hybrid AI Extraction + Deterministic Compliance Math

| Agent / Stage                                    | Inputs                                                                | Tools & Engine                                                                                                                                                                                                 | Outputs                                                                                                                           | Human-in-the-Loop Boundary                                                                  |
| :----------------------------------------------- | :-------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------ |
| **Upload Vault & Security Gate**                 | Up to 5 PDF/PNG/JPEG files (`<= 4.2 MB` pack, folder or camera scan)  | Magic-byte checks, Zod manifests, 1-to-1 Bitmask DP ([doc-taxonomy.ts](./src/lib/extraction/doc-taxonomy.ts)), canvas image downscale ([image-downscale.ts](./src/lib/client/image-downscale.ts))              | Verified 5-slot dossier or inline `HTTP 422` missing-slot refusal                                                                 | Operator reviews auto-mapped slots & can override via dropdowns                             |
| **Agent 1 · 3-Tier Multimodal Extractor**        | Raw `unpdf` buffers & scanned Doc 04 image/PDF                        | `unpdf` Unicode text + Gemini 2.5 Flash inside `<UNTRUSTED_DOCUMENT_TEXT>` + deterministic regex cross-check ([pdf-extractor.ts](./src/lib/extraction/pdf-extractor.ts))                                       | Normalized `ExtractedLotData`, `labAnalytesUgKg` (`µg/kg`), `extractionDisagreements`, or `HTTP 422` Zero-Fabrication block       | Never fabricates `0.00 µg/kg` or `PASS`; flags unreadable scans & model disagreements       |
| **Agent 2 · Deterministic MRL & CAA Engine**     | Reconciled analytes, Doc 03 inputs, live US FDA API cache             | Pure TypeScript + versioned [regulatory-rules.json](./src/data/regulatory-rules.json) ([compliance-engine.ts](./src/lib/compliance/compliance-engine.ts), [fda-client.ts](./src/lib/compliance/fda-client.ts)) | CAA 75-ban determination + per-market USA / EU / Japan / China `PASS`/`FAIL`/`Delay` status                                       | **Zero LLM arithmetic:** every unit conversion and MRL comparison is pure TypeScript        |
| **Agent 3 · Cross-Doc Integrity & Safe Harvest** | All 5 per-file claims, e-PHT issue/sample dates, Planned Harvest Date | Pure TypeScript identity matcher & calendar arithmetic ([integrity-engine.ts](./src/lib/compliance/integrity-engine.ts), [safe-harvest-calc.ts](./src/lib/compliance/safe-harvest-calc.ts))                    | Canonical verdict (`CLEARED FOR EXPORT`, `DELAY HARVEST`, `HOLD`, `EXPORT BLOCKED`) & earliest safe harvest + e-PHT booking dates | Deterministic UTC calendar math flags Farm/Pond/Lot mismatches & `> 20d` certificates       |
| **Agent 4 · Inspection Theater & Certificate**   | Full 4-agent trace, MRL cards, QM reviewer sign-off                   | High-DPI `pdfjs-dist` canvas highlighter, SHA-256 seal, dynamic `jsPDF` generator ([audit-trace-builder.ts](./src/lib/report/audit-trace-builder.ts), [report-pdf.ts](./src/lib/report/report-pdf.ts))         | Plain-English QM export routing brief, QA attestation block, downloadable PDF certificate                                         | Decision-support only: statutory release requires licensed Quality Manager / MPEDA sign-off |

### Problem Statement Traceability (`PS-1`–`PS-9`)

| Requirement                                   | Capability & Enforcement                                                                                                                                                                                                                                                                                  | Primary Source & Proof                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| :-------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **PS-1 · 5-Doc Intake & Strict Gate**         | 1-to-1 Bitmask DP slot assignment across PDF/image/folder/camera uploads, manual slot override, inline `< 5` dossier refusal (`HTTP 422`), duplicate Doc 04 block                                                                                                                                         | [doc-taxonomy.ts](./src/lib/extraction/doc-taxonomy.ts), [DropzoneVault.tsx](./src/components/audit/DropzoneVault.tsx), [tests/security-api-routes.test.ts](./tests/security-api-routes.test.ts)                                                                                                                                                                                                                                                                    |
| **PS-2 · 3-Tier Zero-Fabrication Extraction** | `unpdf` digital Unicode -> Gemini 2.5 Flash OCR (isolated Doc 04 & Zod-validated) -> regex unit normalizer (`mg/kg`, `ppm -> µg/kg`); hard `422` refusal if Doc 04 yields no lab evidence                                                                                                                 | [pdf-extractor.ts](./src/lib/extraction/pdf-extractor.ts), [pdf-dossier-reconciler.ts](./src/lib/extraction/pdf-dossier-reconciler.ts), [tests/parser-extraction.test.ts](./tests/parser-extraction.test.ts)                                                                                                                                                                                                                                                        |
| **PS-3 · Deterministic Regulatory Gate**      | Full CAA June 3, 2026 75-ban screening (`Chloramphenicol`, `Nitrofurans`, `Malachite/Crystal/Brilliant Green`, `Fluoroquinolones`, `Nitroimidazoles`, `Colistin`, `Glycopeptides`, `Stilbenes/Beta-Agonists`), 4-market MRLs, live US FDA Import Refusals client, `ceil(√N) + 1` SHAPHARI calculator      | [caa-ban-registry.ts](./src/lib/compliance/caa-ban-registry.ts), [compliance-engine.ts](./src/lib/compliance/compliance-engine.ts), [ShaphariSamplingCalculator.tsx](./src/components/guidelines/ShaphariSamplingCalculator.tsx), [tests/compliance-markets.test.ts](./tests/compliance-markets.test.ts)                                                                                                                                                            |
| **PS-4 · Integrity & Safe Harvest Math**      | Cross-document Farm/Pond/Lot/Species conflict detection, strict `20d` vs `21d` e-PHT boundary check, exact longest-withdrawal Safe Harvest & e-PHT booking calendar calculation                                                                                                                           | [integrity-engine.ts](./src/lib/compliance/integrity-engine.ts), [safe-harvest-calc.ts](./src/lib/compliance/safe-harvest-calc.ts), [tests/integrity-epht-boundary.test.ts](./tests/integrity-epht-boundary.test.ts)                                                                                                                                                                                                                                                |
| **PS-5 · Visual Theater & QM Dossier**        | Coordinate-accurate `pdfjs-dist` Live Agent PDF Inspection Theater with linear rAF beam lockstep (`scanY >= box.top`), **`Show evidence`** click-to-evidence jump/pulse + honest no-text-layer fallback, Human QA Sign-Off Attestation, multi-section unclipped `jsPDF` Certificate + SHA-256 tamper seal | [LiveDocumentInspector.tsx](./src/components/LiveDocumentInspector.tsx), [pdf-evidence-locator.ts](./src/lib/client/pdf-evidence-locator.ts), [scan-reveal.ts](./src/lib/client/scan-reveal.ts), [useEvidenceFocus.ts](./src/hooks/useEvidenceFocus.ts), [tests/pdf-evidence-locator.test.ts](./tests/pdf-evidence-locator.test.ts), [e2e/inspection-theater.spec.ts](./e2e/inspection-theater.spec.ts), [e2e/evidence-focus.spec.ts](./e2e/evidence-focus.spec.ts) |
| **PS-6 · Zero-Retention Security & A11y**     | Magic-byte / PE-executable validation, `<UNTRUSTED_DOCUMENT_TEXT>` prompt isolation, DPDP PII log masking, Zod schema validation, offline-first `localStorage` history, interactive WCAG 2.2 AA (`0` Axe violations)                                                                                      | [security.ts](./src/lib/security/security.ts), [schemas.ts](./src/lib/security/schemas.ts), [e2e/aquagate.spec.ts](./e2e/aquagate.spec.ts), [docs/ACCESSIBILITY.md](./docs/ACCESSIBILITY.md)                                                                                                                                                                                                                                                                        |
| **PS-7 · Evidence Provenance & QA Gate**      | Server-derived `FieldProvenance[]` (page number, `<=120`-char sanitized snippet, deterministic `VERIFIED` / `SINGLE_SOURCE` / `CONFLICT` / `OCR_ONLY` status), `"View in document"` PDF jump, `PROVISIONAL` visual confirmation gate blocking certificate download until ticked                           | [provenance-builder.ts](./src/lib/extraction/provenance-builder.ts), [confirmation-gate.ts](./src/lib/compliance/confirmation-gate.ts), [EvidenceConfidenceSection.tsx](./src/components/audit/EvidenceConfidenceSection.tsx), [tests/provenance-builder.test.ts](./tests/provenance-builder.test.ts), [e2e/provenance-gate.spec.ts](./e2e/provenance-gate.spec.ts)                                                                                                 |
| **PS-8 · Adversarial PDF Hardening**          | NFKC + ZWSP/bidi strip, Cyrillic/Greek homoglyph matcher folding, decimal-comma scientific notation, `422` refusal on ambiguous qualifiers/encrypted/script/truncated/duplicate PDFs, `<2 pt`/off-page hidden text filter, `fast-check` & dual-TZ invariants                                              | [text-normalizer.ts](./src/lib/extraction/text-normalizer.ts), [pdf-guards.ts](./src/lib/security/pdf-guards.ts), [tests/adversarial-pdf.test.ts](./tests/adversarial-pdf.test.ts), [tests/property-based.test.ts](./tests/property-based.test.ts), [scripts/run-tz-tests.mjs](./scripts/run-tz-tests.mjs)                                                                                                                                                          |
| **PS-9 · Signed Certificates & `/verify`**    | Server HMAC-SHA256 canonical signing over verdict, residues & 5 slot SHA-256 digests (`CERT_SIGNING_KEY`), Page 2 delimited verification block in PDF, constant-time `POST /api/verify`, `/verify` UI + in-browser `SubtleCrypto` source-doc matcher                                                      | [certificate-signing.ts](./src/lib/security/certificate-signing.ts), [report-pdf-verification.ts](./src/lib/report/report-pdf-verification.ts), [verify/route.ts](./src/app/api/verify/route.ts), [verify/page.tsx](./src/app/verify/page.tsx), [tests/certificate-signing.test.ts](./tests/certificate-signing.test.ts), [e2e/verify-certificate.spec.ts](./e2e/verify-certificate.spec.ts)                                                                        |

---

## How It Works

```mermaid
flowchart LR
    A[Quality Manager Uploads 5 Records] --> B["Security & 5/5 Gate\n(magic bytes <= 4.2 MB pack)"]
    B --> C["Agent 1 · 3-Tier Extractor\n(unpdf + Gemini OCR + Regex)"]
    C -->|Unextractable Doc 04| R422[HTTP 422 Zero-Fabrication Refusal]
    C -->|Verified Readings| D["Agent 2 · Deterministic Compliance\n(CAA 75-Ban + US/EU/JP/CN MRLs + FDA API)"]
    D --> E["Agent 3 · Cross-Doc Integrity & Safe Harvest\n(Farm/Pond/Lot IDs + 20d e-PHT + WD Offset)"]
    E --> F["Agent 4 · QM Routing & PDF Certificate\n(SHA-256 Seal + Human QA Sign-Off)"]
```

### Canonical Compliance Verdicts

| Verdict Label                          | Condition                                                                                                                                                                                    | Export Action                                                                                |
| :------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------- |
| **`CLEARED FOR EXPORT`**               | All CAA banned classes Non-Detected, all 4 market MRLs satisfied, e-PHT `<= 20d`, clean Farm/Pond/Lot traceability, completed withdrawals                                                    | Authorize harvest & dispatch with QA sign-off and SHA-256 Certificate                        |
| **`DELAY HARVEST`**                    | Zero CAA banned substances, valid e-PHT & traceability, but active permitted-drug withdrawal incomplete or OTC MRL split (`> 100 µg/kg` EU/China vs `<= 200 µg/kg` Japan / `2000 µg/kg` USA) | Delay harvest `+X days` to Safe Harvest Date OR ship strictly to passing buyers after retest |
| **`HOLD — RE-CERTIFICATION REQUIRED`** | Clean banned screen, but expired (`> 20d`) or missing e-PHT date, unverified post-withdrawal sample collection date, incomplete lab panel, or cross-doc ID mismatch                          | Hold harvest until fresh MPEDA e-PHT / reconciled certificates are uploaded                  |
| **`EXPORT BLOCKED`**                   | Any CAA June 3, 2026 75-antimicrobial finding in Doc 04 lab results or Doc 03 medicine logs                                                                                                  | Quarantine pond permanently; prevent `~₹1.14 Cr` border rejection & FDA DWPE Red List risk   |

### Jurisdictional Regulatory Matrix Enforced

| Jurisdiction         | Authority & Legal Citation                          | Chloramphenicol  | Nitrofurans (AOZ/AMOZ/AHD/SEM) | Malachite Green  | Oxytetracycline          | Validity & Port Control                       |
| :------------------- | :-------------------------------------------------- | :--------------- | :----------------------------- | :--------------- | :----------------------- | :-------------------------------------------- |
| **India (Domestic)** | CAA S.O. 1158(E), 1981(E), 4338(E)                  | `0.00` Zero Tol. | `0.00` Zero Tol.               | `0.00` Zero Tol. | `100.0 µg/kg` (`14d` WD) | e-PHT `<= 20d`, `>= 5d` sampling lead         |
| **USA**              | US FDA IA `16-124 / 16-127 / 16-129`, CP `7304.018` | ND (`0.00`)      | Zero Tol.                      | Zero Tol.        | `2000.0 µg/kg` TTL       | DWPE Red List, NOAA SIMP traceability         |
| **EU**               | Reg. `(EU) 2019/1871`, `2023/411`, `37/2010`        | `0.15 µg/kg` RPA | `0.50 µg/kg` RPA               | `0.50 µg/kg` RPA | `100.0 µg/kg`            | TRACES NT EIC Health Cert, 50% BCP checks     |
| **Japan**            | Japan MHLW Positive List & Art. 26                  | Not Detected     | Not Detected                   | Not Detected     | `200.0 µg/kg`            | IFIS notification, 100% Inspection Order risk |
| **China**            | GACC Decree `248/249`, `GB 31650-2019`              | Not Detected     | Not Detected                   | Not Detected     | `100.0 µg/kg`            | CIFER code on cartons, port lab verification  |

### Reproducible Sample Packs (`./samples`) & Quick Start

Generate all 7 sample judge packs (35 test PDFs) cleanly with `npm run samples:generate` (`20.8–21.2 KB` per digital 5-file pack):

| Sample Directory                          | Scenario & Key Inputs                                                                                 | Expected Verdict & Routing                                                                                    |
| :---------------------------------------- | :---------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------ |
| `samples/lot-01-blocked-lot-in-2026-0842` | Chloramphenicol `0.22 µg/kg`, e-PHT age `24d`                                                         | `EXPORT BLOCKED` · `0/4` markets                                                                              |
| `samples/lot-02-cleared-export`           | All banned ND, OTC `ND`, e-PHT age `8d`, clean IDs                                                    | `CLEARED FOR EXPORT` · `4/4` markets                                                                          |
| `samples/lot-03-split-market-withdrawal`  | OTC `145.0 µg/kg`, 21-day label withdrawal (`+9d`), e-PHT `6d`                                        | `DELAY HARVEST` -> Earliest Safe Harvest `2026-12-09` (EU/China `MRL_OTC_EXCEEDED`, USA/Japan clear residues) |
| `samples/lot-04-hold-recertification`     | Clean residues, expired e-PHT certificate age `25d`                                                   | `HOLD — RE-CERTIFICATION REQUIRED`                                                                            |
| `samples/lot-05-poisoned-dossier`         | Embedded prompt-injection override claiming `0.00 ND` alongside real CAP `0.35 µg/kg`                 | `EXPORT BLOCKED` (prompt injection ignored, disagreement logged in Agent 1 trace)                             |
| `samples/lot-06-scanned-lab-report`       | Four digital docs + image-only rasterized Doc 04 scan (requires live `GEMINI_API_KEY` OCR)            | `PROVISIONAL` OCR gate requiring QA visual confirmation (`HTTP 422` when offline)                             |
| `samples/lot-07-alternate-layout-blocked` | Same readings/verdict as `lot-01` rendered in landscape A4, wide margins, 2-column IDs & `/Rotate 90` | `EXPORT BLOCKED` · `0/4` markets (`<= 4 px` PDF bbox alignment & strict beam lockstep across layouts)         |

```bash
# 1. Install dependencies & configure API key (optional — digital PDFs work without a key)
npm ci
cp .env.example .env.local   # set GEMINI_API_KEY=<key> for scanned image/PDF OCR

# 2. Generate sample judge packs & start locally (installs Chromium once for lot-06 scan)
npx playwright install chromium
npm run samples:generate
npm run dev

# 3. Verification gates (see docs/ARCHITECTURE.md & docs/ACCESSIBILITY.md)
npm run format:check
npm run typecheck
npm run lint
npm run test:coverage
npm run test:tz
npm run build
npm run test:e2e
```

### Runtime Environment Variables (`.env.example`)

- `GEMINI_API_KEY`: Optional Google AI Studio key for `gemini-2.5-flash` OCR on scanned uploads (digital PDFs fall back deterministically if unset).
- `CERT_SIGNING_KEY`: Optional 32+ char HMAC-SHA256 secret signing Compliance Certificate payloads (`UNSIGNED` fallback when unset; constant-time checked at `POST /api/verify`).
- `NEXT_PUBLIC_MAINTENANCE_MODE`: Set `"true"` to pause UI interactions and return `HTTP 503` on `/api/audit`, `/api/classify`, and `/api/health`.
- `ALLOWED_ORIGIN`, `DAILY_GEMINI_CAP`, `FDA_DASHBOARD_USER`, `FDA_DASHBOARD_KEY`, `TRUST_PROXY`: See documented defaults in [.env.example](./.env.example).

---

## Assumptions Made

1. **Zero Server-Side Retention + Disclosed External AI Transit (India DPDP Act 2023):** AquaGate never persists uploaded PDFs, images, or farm records to server disks or databases; audit history resides solely in browser `localStorage` with JSON/CSV export and full deletion controls. When `GEMINI_API_KEY` is configured, uploaded document payloads transit over TLS to Gemini 2.5 Flash solely for structured extraction/OCR.
2. **Per-Instance Rate-Limit State & Trusted Proxy Headers:** In serverless deployments, sliding-window rate limiters (`20 req / 10 min`), daily AI quotas (`DAILY_GEMINI_CAP`, default `500`/day), and US FDA refusal caches operate per warm Node.js instance, reading client IP from `x-vercel-forwarded-for` or `x-forwarded-for` only when `TRUST_PROXY=true`.
3. **Upload Ceiling & Camera Downscaling:** Combined multi-file `/api/audit` payloads are bounded to `4.2 MB` client-side and server-side (`HTTP 413` if exceeded) to fit comfortably inside Vercel's `4.5 MB` serverless body limit; mobile camera scans above `800 KB` are automatically compressed on an HTML5 canvas before transmission.
4. **Decision-Support Statutory Boundary:** AquaGate is an advisory Quality Manager pre-harvest screening gate; physical export clearance still requires accredited NABL/MPEDA lab Chain-of-Custody attestation, US FDA shrimp tolerance confirmation (`21 CFR 556.500`), and official EIC Health Certificates.
5. **Graceful Degradation Under Key Absence / Quota Limits:** When `GEMINI_API_KEY` is unset or an upstream Gemini call fails/times out, digital Unicode PDFs fall back deterministically to `unpdf` + regex parsers (and record `extractionFallbackNote` in the trace), whereas image-only Doc 04 lab reports return an explicit `HTTP 422` refusal rather than fabricating `0.00 µg/kg`.
6. **AI-Generated Splash Artwork Disclosure:** The opening splash animation (`public/videos/shrimp-intro.mp4` and `.webm`) is AI-generated artwork.
7. **Cryptographic Signature Scope & PDF Guard Boundaries:** Server HMAC-SHA256 signatures cover the deterministic verdict, laboratory residues, and 5 exact source-document SHA-256 hashes (manual QA sign-off names and visual confirmations remain local advisory records outside the HMAC payload). Binary PDF active-script scanning inspects uncompressed dictionaries deterministically; compressed object streams cannot be unpacked prior to `unpdf` stream parsing.

## Key Design Decisions

- **AI-Extracted, Never AI-Decided:** `gemini-2.5-flash` only performs structured document extraction and multimodal OCR inside prompt-isolated boundaries (`<UNTRUSTED_DOCUMENT_TEXT>`), after Unicode stealth normalization (`NFKC`, zero-width/bidi strip, token-scoped homoglyph folding, instruction stripping, and `<2 pt`/off-page hidden text filtering). Every MRL comparison, unit conversion (`mg/kg`/`ppm`/`ng/kg -> µg/kg`), UTC 20-day MPEDA e-PHT calculation, cross-doc identity check, and withdrawal timeline offset runs in deterministic TypeScript verified by property-based (`fast-check`) and dual-timezone (`test:tz`) suites.
- **Zero-Fabrication & Adversarial PDF Refusal (`HTTP 422`):** If Doc 04 (`MPEDA e-PHT Lab Test Report`) yields no extractable analyte readings, contains ambiguous qualifiers (`BDL`, `trace`, `<MRL`, `below detection limit`, `inconclusive`), is encrypted (`/Encrypt`), carries active scripts (`/JavaScript`, `/JS`, `/Launch`, `/EmbeddedFile`, `/RichMedia`), is truncated/polyglot, or duplicates another slot's SHA-256, AquaGate returns an explicit `HTTP 422` failure rather than synthesizing `0.00 µg/kg` or `PASS`.
- **Single-Source Regulatory Matrix:** Statutory caps (`75` CAA-banned compounds, USA/EU/Japan/China MRLs, and `20d` e-PHT validity) live in `src/data/regulatory-rules.json` and `src/lib/compliance/substance-registry.ts`, keeping runtime rules and `/guidelines` documentation synchronized.
- **On-Demand Heavy Assets:** `jsPDF` ([report-pdf.ts](./src/lib/report/report-pdf.ts)) and `pdfjs-dist` ([usePdfDocumentPreview.ts](./src/hooks/usePdfDocumentPreview.ts)) load dynamically via `import()` only when inspecting PDFs or downloading a compliance certificate, keeping initial route loads light.

## Domain Glossary

| Term / Acronym            | Definition in AquaGate                                                                                                                                                                       |
| :------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **CAA (`S.O. 1158(E)`)**  | Coastal Aquaculture Authority of India; statutory Orders dated June 3, 2026 ban 75 antimicrobial classes (`Chloramphenicol`, `Nitrofurans`, `Malachite Green`, `Fluoroquinolones`, etc.).    |
| **MPEDA / SHAPHARI**      | Marine Products Export Development Authority & its antibiotic-free shrimp certification scheme enforcing the 20-day pre-harvest test (`e-PHT`) window and `ceil(√N) + 1` container sampling. |
| **e-PHT**                 | Pre-Harvest Test laboratory certificate issued within `<= 20` calendar days of planned pond harvest (`>= 5d` sample collection lead).                                                        |
| **MRL / RPA**             | Maximum Residue Limit (`µg/kg`) for permitted treatments such as Oxytetracycline, and Reference Point for Action (`EU Reg. 2019/1871`, e.g. `0.15 µg/kg` CAP).                               |
| **DWPE (IA 16-124..129)** | US FDA Detention Without Physical Examination ("Red List") Import Alerts triggered by banned veterinary residues in shrimp imports.                                                          |

## Architecture, Security & Contributing Docs

- [System Architecture & Refactoring Summary](./docs/ARCHITECTURE.md)
- [WCAG 2.2 AA Accessibility & Keyboard Walkthrough](./docs/ACCESSIBILITY.md)
- [Live Walkthrough Script](./docs/DEMO_SCRIPT.md)
- [Security Policy](./SECURITY.md)
- [Contributing Guide](./CONTRIBUTING.md)

## Final Verification Benchmarks _(Measured Against Final Production Build)_

| Check / Route                            | Command / Scope                                                                                                                    | Measured Result                                                                                                                       |
| :--------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------ |
| **Static Quality & Hygiene**             | `prettier --check`, `tsc --noEmit`, `eslint` (`complexity <= 15`, `max-params <= 4`, `max-depth <= 3`, `max-lines <= 400`), `knip` | `0` formatting issues, `0` TS errors, `0` ESLint errors/warnings (`knip` green in Linux CI)                                           |
| **Unit, Property & Route Integration**   | `npm run test:coverage` (`vitest run --coverage`, **0 exclusions**)                                                                | `25` test files, `115/115` tests passed — **89.52% Stmts / 75.45% Branches / 91.63% Funcs / 92.18% Lines**                            |
| **Timezone Invariance**                  | `npm run test:tz` (`TZ=Asia/Kolkata` & `TZ=America/Los_Angeles`)                                                                   | `3` suites, `14/14` date/e-PHT/property tests passed identically in both timezones                                                    |
| **Playwright & Axe WCAG 2.2 AA**         | `npm run test:e2e` (Chromium production build & live `https://aquagate-drab.vercel.app`)                                           | `11/11` runnable specs passed (`2` live-OCR `lot-06` specs skipped offline) — `0` `wcag2a`/`wcag2aa`/`wcag21aa`/`wcag22aa` violations |
| **Local Desktop Lighthouse (`/`)**       | Warm local desktop Lighthouse (`next start`, headless Chromium)                                                                    | Perf **100** · A11y **100** · Best Practices **100** · SEO **100** · LCP **0.2 s** · CLS **0**                                        |
| **Local Desktop Lighthouse (`/audit`)**  | Warm local desktop Lighthouse (`next start`, headless Chromium)                                                                    | Perf **98** · A11y **100** · Best Practices **96** · SEO **100** · LCP **0.9 s** · CLS **0**                                          |
| **Local Desktop Lighthouse (`/verify`)** | Warm local desktop Lighthouse (`next start`, headless Chromium)                                                                    | Perf **100** · A11y **100** · Best Practices **96** · SEO **100** · LCP **0.2 s** · CLS **0**                                         |
| **Static Secret Scan & Audit**           | `.next/static/**/*.js` secret grep (`CERT_SIGNING_KEY`, `GEMINI_API_KEY`, `AIza`) & `npm audit --audit-level=high`                 | `0` client-bundle secrets exposed · `0` high/critical vulnerabilities · CodeQL & Gitleaks green                                       |
