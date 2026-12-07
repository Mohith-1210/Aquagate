# AquaGate — Autonomous Pre-Harvest Antibiotic-Residue & Export-Lot Compliance Gate

> **Live Deployment:** [https://aquagate-drab.vercel.app/](https://aquagate-drab.vercel.app/)  
> **Hackathon Track:** Agentic AI and Automation · **Target Persona:** Indian Shrimp Export Quality Managers

---

## 1. Problem Statement & Quantified Real-World Impact

Indian coastal shrimp exporters (**Andhra Pradesh, Odisha, Tamil Nadu, Gujarat, and West Bengal**) lose crores annually at foreign destination borders because veterinary drug contamination and expired pre-harvest lab certificates are only discovered **after** ponds are netted, packed into reefers, and shipped overseas:

- **35 Rejected Consignments (547.54 MT) in 2025–2026:** Direct border rejection losses totaled **₹39.90 Crore** (**~₹1.14 Cr** average per container loss reported in Lok Sabha Q.2565), compounded by **₹4.5 Lakh+** in emergency port lab testing, demurrage, and cold-chain destruction costs.
- **Annual Farm Audits Miss Pond-Lot Contamination:** Empirical US FDA data shows **73% of US FDA Import Refusals** occurred on facilities holding active annual BAP certifications—proving yearly paperwork audits cannot catch pond-level inputs days before harvest.
- **Single-Hit Border Lockouts:** One positive sample triggers **US FDA DWPE (Detention Without Physical Examination)** Red List placement (requiring 5–12 consecutive clean lots to remove), **EU Commission Reg. (EU) 2023/411** (50% mandatory Indian aquaculture border sampling) & RASFF alerts, **Japan MHLW Article 26** 100% Inspection Orders, and **China GACC Decree 248/249** CIFER code suspension.
- **June 3, 2026 CAA 75-Antimicrobial Ban Expansion:** Coastal Aquaculture Authority Orders **S.O. 1158(E), S.O. 1981(E) & S.O. 4338(E)** prohibit 75 antimicrobials across hatcheries and farms, alongside **MPEDA/SHAPHARI's mandatory 20-day e-PHT lab validity cap** (checked directly against harvest date by AquaGate, while Safe Harvest calculations include a **5-day pre-harvest e-PHT booking buffer** after drug withdrawal finishes).

**AquaGate shifts compliance verification upstream—before the harvest net ever hits the water.** Quality Managers upload 5 raw pond-lot records and receive an instant multi-market routing verdict, Safe Harvest Date schedule, cross-document integrity check, and downloadable Quality Manager PDF certificate.

---

### Problem Statement Traceability Matrix (`PS-1`–`PS-6`)

| Requirement | Capability & Enforcement | Primary Source & Proof |
| :--- | :--- | :--- |
| **PS-1 · 5-Doc Intake & Strict Gate** | 1-to-1 Bitmask DP slot assignment across PDF/image/folder/camera uploads, manual slot override, inline `< 5` dossier refusal (`HTTP 422`), duplicate Doc 04 block | [doc_taxonomy.ts](./src/lib/doc_taxonomy.ts), [DropzoneVault.tsx](./src/components/audit/DropzoneVault.tsx), [tests/security-api-routes.test.ts](./tests/security-api-routes.test.ts) |
| **PS-2 · 3-Tier Zero-Fabrication Extraction** | `unpdf` digital Unicode -> Gemini 2.5 Flash OCR (isolated Doc 04 & Zod-validated) -> regex unit normalizer (`mg/kg`, `ppm -> µg/kg`); hard `422` refusal if Doc 04 yields no lab evidence | [pdf-extractor.ts](./src/lib/pdf-extractor.ts), [pdf-dossier-reconciler.ts](./src/lib/pdf-dossier-reconciler.ts), [tests/parser-extraction.test.ts](./tests/parser-extraction.test.ts) |
| **PS-3 · Deterministic Regulatory Gate** | Full 7-class CAA June 3, 2026 75-ban screening (`Chloramphenicol`, `Nitrofurans`, `Malachite/Crystal/Brilliant Green`, `Fluoroquinolones`, `Nitroimidazoles`, `Colistin`, `Glycopeptides`, `Stilbenes/Beta-Agonists`), 4-market MRLs, live US FDA Import Refusals client, `ceil(√N) + 1` SHAPHARI calculator | [caa-ban-registry.ts](./src/lib/caa-ban-registry.ts), [compliance-engine.ts](./src/lib/compliance-engine.ts), [ShaphariSamplingCalculator.tsx](./src/components/guidelines/ShaphariSamplingCalculator.tsx), [tests/compliance-markets.test.ts](./tests/compliance-markets.test.ts) |
| **PS-4 · Integrity & Safe Harvest Math** | Cross-document Farm/Pond/Lot/Species conflict detection, strict `20d` vs `21d` e-PHT boundary check, exact longest-withdrawal Safe Harvest & e-PHT booking calendar calculation | [integrity-engine.ts](./src/lib/integrity-engine.ts), [safe-harvest-calc.ts](./src/lib/safe-harvest-calc.ts), [tests/integrity-epht-boundary.test.ts](./tests/integrity-epht-boundary.test.ts) |
| **PS-5 · Visual Theater & QM Dossier** | High-DPI `pdfjs-dist` Live Agent PDF Inspection Theater with bounding-box locks, Human QA Sign-Off Attestation, multi-section unclipped `jsPDF` Certificate + SHA-256 tamper seal | [LiveDocumentInspector.tsx](./src/components/LiveDocumentInspector.tsx), [VerdictPanel.tsx](./src/components/audit/VerdictPanel.tsx), [report-pdf.ts](./src/lib/report-pdf.ts), [tests/qm-and-pdf.test.ts](./tests/qm-and-pdf.test.ts) |
| **PS-6 · Zero-Retention Security & A11y** | Magic-byte / PE-executable validation, `<UNTRUSTED_DOCUMENT_TEXT>` prompt isolation, DPDP PII log masking, Zod schema validation, offline-first `localStorage` history, interactive WCAG 2.2 AA (`0` Axe violations) | [security.ts](./src/lib/security.ts), [schemas.ts](./src/lib/schemas.ts), [e2e/aquagate.spec.ts](./e2e/aquagate.spec.ts), [docs/ACCESSIBILITY.md](./docs/ACCESSIBILITY.md) |

---

## 2. System Architecture & 4-Agent Verification Pipeline

```mermaid
flowchart TD
    U[Quality Manager Uploads 5 Records] --> G["Security Guardrail<br/>Magic Bytes + 10MB Cap + Rate Limit"]
    G --> C["1-to-1 Slot Classifier<br/>(/api/classify + Bitmask DP)"]
    C --> D{All 5 Mandatory<br/>Slots Present?}
    D -- No --> R["Inline Dossier Refusal (HTTP 422)"]
    D -- Yes --> A1["Agent 1: 3-Tier Multimodal Extractor<br/>unpdf -> Gemini 2.5 Flash -> Deterministic Parser"]
    A1 --> A2["Agent 2: Deterministic Rule Engine<br/>India CAA 75-Ban + 4-Market MRLs + Live FDA Cache"]
    A2 --> A3["Agent 3: Integrity & Safe-Harvest Router<br/>Farm/Pond/Lot Cross-Check + 20d e-PHT + Withdrawal Calc"]
    A3 --> A4["Agent 4: Executive Certificate & Trail<br/>SHA-256 Seal + jsPDF Report + QM Action Brief"]
```

```text
+-----------------------------------------------------------------------------+
| Upload Vault (5 Mandatory Records: PDF / PNG / JPEG)                        |
| 01 CAA Farm ID · 02 Hatchery Seed · 03 Input Log · 04 e-PHT Lab · 05 Slip   |
+--------------------------------------+--------------------------------------+
                                       v
+-----------------------------------------------------------------------------+
| Agent 1 · Extraction (src/lib/pdf-extractor.ts + deterministic-parser.ts)   |
| - Tier 1: unpdf digital Unicode extraction (decompressed object streams)    |
| - Tier 2: Gemini 2.5 Flash OCR & JSON inside <UNTRUSTED_DOCUMENT_TEXT>      |
| - Tier 3: Multi-line table & wrapped-date regex fallback (zero fabrication) |
+--------------------------------------+--------------------------------------+
                                       v
+-----------------------------------------------------------------------------+
| Agent 2 · Deterministic MRL Gate (src/lib/compliance-engine.ts)             |
| - Declarative rules (src/data/regulatory-rules.json v2.2.0)                 |
| - Live US FDA Import Refusals client (src/lib/fda-client.ts, 15m TTL cache) |
| - Zero-LLM numeric unit checks (mg/kg & ppm -> ug/kg)                       |
+--------------------------------------+--------------------------------------+
                                       v
+-----------------------------------------------------------------------------+
| Agent 3 · Cross-Doc Integrity & Router (src/lib/integrity-engine.ts)        |
| - Cross-validates Farm ID, Pond ID, Species, Lot ID across all 5 files      |
| - Enforces MPEDA 20-day validity + 5-day sampling lead + drug withdrawal    |
+--------------------------------------+--------------------------------------+
                                       v
+-----------------------------------------------------------------------------+
| Agent 4 · Decision Brief & Certificate (src/lib/qm-guidance.ts + report-pdf) |
| - SHA-256 tamper-evident seal + Executive Quality Manager PDF download      |
+-----------------------------------------------------------------------------+
```

### Design Rationale: Why Hybrid AI Extraction + Deterministic Compliance Math?

| Responsibility | Engine Used | Why? |
| :--- | :--- | :--- |
| Document layout understanding, OCR on skewed phone scans, multi-line ReportLab table cells, wrapped dates (`24-Nov-202\n6`) | **Tier 1 `unpdf` + Agent 1 Gemini 2.5 Flash + Deterministic Parser** | Unstructured PDF tables and scanned lab sheets break brittle static templates. For scanned image/PDF Doc 04 reports, Gemini 2.5 Flash extracts & normalizes `measuredUgKg` values (`mg/kg`/`ppm -> ug/kg`) before passing them downstream. |
| Antimicrobial bans, MRL/RPA comparisons, withdrawal countdowns, `ePhtAgeDays <= 20`, cross-doc mismatch detection | **Agents 2 & 3 (100% Pure TypeScript Arithmetic + JSON Rulebook)** | Regulatory thresholds cannot tolerate LLM rounding drift or hallucinated `0.00` values. Agents 2 & 3 execute all arithmetic comparisons and compliance verdicts deterministically with zero LLM decision delegation. |

---

## 3. Verdicts & Multi-Market Regulatory Thresholds

### Canonical Compliance Verdicts

| Verdict Status | Canonical Label | Condition | Export Action |
| :--- | :--- | :--- | :--- |
| **Export Ready** | `CLEARED FOR EXPORT` | All screened CAA banned classes (Chloramphenicol, Nitrofurans/AOZ/AMOZ/AHD/SEM, Malachite Green, Crystal Violet, Fluoroquinolones, Nitroimidazoles, Colistin) ND, all MRLs within limit, valid e-PHT (`<= 20d`), clean integrity across 5 docs, withdrawal completed | Approve harvest & dispatch to eligible markets |
| **Partially Eligible** | `DELAY HARVEST` | Zero prohibited CAA drugs, valid dossier, but reversible withdrawal hold or selective market MRL split (e.g. OTC `140 µg/kg` passes USA/Japan but fails EU/China `100 µg/kg`) | Hold harvest until Safe Harvest Date OR route strictly to eligible destinations after passing retest |
| **Blocked** | `EXPORT BLOCKED` / `HOLD — RE-CERTIFICATION REQUIRED` | Any CAA banned residue or input detected, expired e-PHT (`> 20d`), incomplete core panel, or cross-document Farm/Pond/Lot integrity conflict | Freeze harvest/packing; prevent **~₹1.14 Cr** border rejection loss |

### Jurisdictional Regulatory Thresholds Enforced

| Jurisdiction | Authority & Legal Citation | Chloramphenicol (CAP) | Nitrofurans (AOZ/AMOZ/AHD/SEM) | Malachite Green | Oxytetracycline (OTC) | Validity & Port Control |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **India (Domestic)** | CAA S.O. 1158(E), 1981(E), 4338(E) | `0.00` Zero Tol. | `0.00` Zero Tol. | `0.00` Zero Tol. | `100.0 µg/kg` (`14d` WD) | e-PHT `<= 20d`, `>= 5d` sampling lead |
| **USA** | US FDA IA `16-124 / 16-127 / 16-129` | ND (`< 0.30 µg/kg`) | Zero Tol. | Zero Tol. | `2000.0 µg/kg` | DWPE Red List, NOAA SIMP traceability |
| **EU** | Reg. `(EU) 2019/1871`, `2023/411`, `37/2010` | `0.15 µg/kg` RPA | `0.50 µg/kg` RPA | `0.50 µg/kg` RPA | `100.0 µg/kg` | TRACES NT EIC Health Cert, 50% BCP checks |
| **Japan** | Japan MHLW Positive List & Art. 26 | Not Detected | Not Detected | Not Detected | `200.0 µg/kg` | IFIS notification, 100% Inspection Order risk |
| **China** | GACC Decree `248/249`, `GB 31650-2019` | ND (`< 0.10 µg/kg`) | Not Detected | Not Detected | `100.0 µg/kg` | 5-yr CIFER code on cartons, port lab test |

---

## 4. User Workflow & Local Setup Guide

### End-to-End Flow

1. **`/` Splash Screen:** Full-viewport watercolor shrimp opening intro transitioning to the workspace (`Enter AquaGate ->`).
2. **`/audit` Vault Upload:** Upload or drag-and-drop PDFs, scanned images, camera photos, or a lot folder. Files are auto-mapped 1-to-1 into the 5 mandatory slots (`CAA Farm ID`, `Hatchery Seed`, `Input & Medicine Log`, `MPEDA e-PHT Lab Report`, `Harvest Batch Slip`).
3. **Live Inspection Theater:** Watch Agent 1 inspect all 5 real documents sequentially on high-DPI `pdfjs-dist` canvases with matched text bounding-box highlights while Agents 2–4 run deterministically.
4. **Verdict & Destination Routing:** Review plain-English Quality Manager findings, Safe Harvest Date timeline, per-market MRL threshold gauges, and live US FDA border alert context.
5. **Executive PDF Certificate:** Download a formal multi-section `jsPDF` Quality Manager Compliance Certificate stamped with a SHA-256 integrity seal.
6. **`/guidelines` & `/history`:** Search 5 regulatory rulebooks with live US FDA refusals, or review/export JSON & CSV backups of saved local audits.

### Local Setup

```bash
# 1. Clone and install dependencies
git clone https://github.com/Mohith-1210/Aquagate.git
cd Aquagate
npm install

# 2. Configure environment variables
cp .env.example .env.local
# Add GEMINI_API_KEY=<your-google-ai-studio-key> in .env.local

# 3. Run Vitest unit & route integration suite with >= 80% coverage + Playwright E2E + Axe WCAG 2.2 AA
npm run test:coverage
npm run build
npx playwright install chromium
npm run test:e2e

# 4. Run static typecheck, Prettier check, security/a11y ESLint, dead-code check, and audit
npm run typecheck
npm run format:check
npm run lint
npx knip
npm audit --audit-level=high

# 5. Start locally (use any 5-PDF pack inside ./samples for live judge drag-and-drop testing; see docs/DEMO_SCRIPT.md)
npm run dev
```

---

## 5. Architecture & Engineering Highlights

- **Security Hardening:** Server-side magic-byte signature verification (rejects spoofed PDFs/executables), `10 MB` per-file & `5`-file limits (`413`/`400`), `sanitizeFilename` path-traversal sanitization, strict `Content-Security-Policy` + HSTS + `X-Frame-Options: DENY` headers in `next.config.ts`, `<UNTRUSTED_DOCUMENT_TEXT>` delimiters with breakout escaping against prompt injection, sliding-window IP rate limiting + `DAILY_GEMINI_CAP` (`500`/day default), automated DPDP Act PII/GPS log redaction, `eslint-plugin-security` (0 ReDoS/object-injection warnings), `npm audit --audit-level=high` (`0` vulnerabilities), and CI enforcement via `.github/workflows/ci.yml`.
- **Performance & Efficiency:** Shared US FDA API client (`src/lib/fda-client.ts`) with a **15-minute in-memory TTL cache** and `4000ms` abort timeout; concurrent buffer reading and document classification (`Promise.all`); dead-code & unused dependency hygiene via `npx knip`; isolated `LiveElapsedClock` (`100ms`) and discrete document-phase transitions preventing full-workspace re-renders; clean `URL.revokeObjectURL` cleanup.
- **Accessibility (WCAG 2.1 AA):** Audited with `npx @axe-core/cli` (WCAG 2.1 Level A & AA — `0` violations across `/`, `/audit`, `/guidelines`, and `/history`) and strict `eslint-plugin-jsx-a11y`: keyboard `"Skip to main content"` link targeting `<main id="main-content">`, valid landmark hierarchy across all routes, global `:focus-visible` indicator rings, ARIA `tablist`/`tabpanel`, `aria-live="polite"` agent reasoning feed, `role="alert"` inline dossier refusals, Escape/backdrop modal dismissal, contrast-verified terracotta ink tokens (`#96391D`), and `prefers-reduced-motion` compliance.

---

## 6. Assumptions Made

1. **Zero Server-Side Retention + Disclosed External AI Transit (India DPDP Act 2023):** AquaGate never writes uploaded PDFs, images, or farm records to server disks or databases; audit history resides exclusively in the operator's browser `localStorage` with JSON/CSV export and full erasure controls. When `GEMINI_API_KEY` is configured, uploaded document text or image payloads are sent transiently over TLS to Google Gemini 2.5 Flash (`/api/classify` & Agent 1 OCR) solely for structured extraction.
2. **Per-Instance Rate-Limit State & Trusted Proxy Headers:** In serverless Vercel deployments, in-memory rate-limit buckets (`src/lib/rate_limit.ts`) and FDA TTL caches (`src/lib/fda-client.ts`) apply per warm Node.js instance, reading client IPs strictly from trusted proxy headers (`x-vercel-forwarded-for` / `TRUST_PROXY=true`).
3. **Decision-Support Boundary:** AquaGate is an upstream operational gate for Quality Managers; statutory health certification, lab Chain-of-Custody verification, US shrimp import-tolerance verification, and EIC/MPEDA/FDA clearances remain required before physical shipment.
4. **Deterministic Mode & Daily AI Quota:** When `GEMINI_API_KEY` is unset, digital Unicode PDFs fall back deterministically to `unpdf` + `deterministic-parser.ts` (scanned-only Doc 04 lab reports still require Vision OCR rather than fabricating zero values). When `GEMINI_API_KEY` is configured and an IP exceeds `DAILY_GEMINI_CAP`, `/api/classify` & `/api/audit` enforce HTTP `429` with `Retry-After` rather than bypassing quota limits.
5. **Verification Fixtures & Sample Packs:** `tests/` runs isolated Vitest unit, security, and Next.js App Router integration tests (`tests/fixtures/pdf-dossier-fixtures.ts`), `e2e/aquagate.spec.ts` validates full-stack Playwright flows + interactive WCAG 2.2 AA (`@axe-core/playwright`), and three standalone 5-PDF judge scenarios are pre-generated in `samples/` (paired with [docs/DEMO_SCRIPT.md](./docs/DEMO_SCRIPT.md)).
