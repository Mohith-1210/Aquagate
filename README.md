# AquaGate — Pre-Harvest Shrimp Export Compliance Auditor

> **Signature:** *Verified before the net hits the water.*  
> A warm coastal-editorial B2B compliance gate for seafood export Quality Managers, powered by a 4-agent pipeline separating multimodal document extraction from deterministic TypeScript MRL rule validation.

---

## Architecture Overview

- **Opening Splash (`/`):** Full-viewport painterly shrimp artwork (`public/images/painterly-shrimp.png`) with Framer Motion entrance, `Instrument Serif` editorial headline, and direct entry into `/audit`.
- **Pre-Harvest Audit Gate (`/audit`):**
  - **Document Dropzone & Camera Scanner Vault:** Drag-and-drop PDFs/images or capture via mobile camera (`Upload PDFs / Images` and `Scan with Camera`), with zero chat text input.
  - **Auto-Classification (`POST /api/classify`):** Immediately classifies uploaded files (max 5 files, 10 MB each, magic-byte verified PDF/PNG/JPEG) into the 5 mandatory pre-harvest slots (`1. CAA Farm ID Certificate`, `2. Hatchery Seed Certificate`, `3. Farm Input & Medicine Log`, `4. MPEDA e-PHT Lab Test Report`, `5. Harvest Batch Slip`) and flags unrelated files as unrecognized.
  - **Strict Incomplete-Dossier Refusal:** Blocks export clearance inline whenever fewer than all 5 mandatory records are present, listing present (`✓`) vs. missing (`✗`) records without browser popups.
  - **Paced 4-Agent Live Execution (`POST /api/audit`):**
    1. **Agent 1 — Multimodal Document Extractor:** Extracts Farm ID, pond unit, species, hatchery details, veterinary inputs, lab analytes (`µg/kg`), dates, and citations via `gemini-2.5-flash` (`@google/genai`) with bounded 25s timeout/1-retry and real-file PDF/content parser fallback.
    2. **Agent 2 — Deterministic MRL & Ban Rule-Checker:** Pure TypeScript decimal evaluation against [`src/rules/market_mrl_rules.json`](./src/rules/market_mrl_rules.json) (India CAA 75-drug ban, EU Reg. 2019/1871 & 2023/411, US FDA Import Alerts 16-124/127/129, Japan MHLW, China GACC GB 31650) plus US FDA Import Refusals API / fallback cache ([`src/rules/fda_refusals_fallback.json`](./src/rules/fda_refusals_fallback.json)).
    3. **Agent 3 — Cross-Document Integrity & Multi-Market Router:** Detects cross-document Farm ID, pond, species, and chronological mismatches; calculates Safe Harvest withdrawal timelines; and evaluates **USA**, **EU**, **Japan**, and **China** independently with visual MRL threshold gauges.
    4. **Agent 4 — Report & Audit Trail Builder:** Compiles final verdict (`Export Ready`, `Partially Eligible`, `Blocked`), Financial Risk Prevented callouts, expandable JSON tool traces, single-page PDF export via `jspdf`, and persistent `localStorage` archiving with UUIDv4 IDs and soft-delete fields.
- **Country Guidelines (`/guidelines`):** High-density 3-column regulatory reference tables with cross-jurisdiction search and a **Live US FDA Border Refusals Radar** under the USA (FDA) tab.
- **Audit History (`/history`):** Persistent `localStorage` ledger with soft-delete archiving (`Show Archived` / `Restore`), 1-click **Export Backup (JSON / CSV)**, and DPDP Act **Erase All Local Data**.
- **Legal & Operations (`/privacy`, `/terms`, `/api/health`):** India DPDP Act Privacy Policy, Decision-Support Terms of Service, Uptime Health Check, PII-masking structured JSON logger (`src/lib/logger.ts`), IP rate limiting (`src/lib/rate_limit.ts`), strict CORS, security headers, and zero-redeploy Maintenance Mode.

---

## Setup & Running Locally

### 1. Install Dependencies
```bash
npm install
```
*(On Windows PowerShell where `npm.ps1` script execution is restricted, use `npm.cmd install`.)*

### 2. Separate Dev vs. Production Keys & Environment Configuration
Copy `.env.example` to `.env.local` for **local development only** (`.env*` except `.env.example` is strictly gitignored):
```bash
cp .env.example .env.local
```
```env
# Use a DEV-ONLY key locally; configure a separate PROD key in Vercel/Hosting secrets
GEMINI_API_KEY=your_dev_gemini_api_key_here
ALLOWED_ORIGIN=http://localhost:3000
MAX_DAILY_AUDITS=50
NEXT_PUBLIC_MAINTENANCE_MODE=false
```
> **Security Rule:** Never reuse your production `GEMINI_API_KEY` on developer laptops, and never paste keys into AI chat logs. See [`docs/RECOVERY_RUNBOOK.md`](./docs/RECOVERY_RUNBOOK.md) for key rotation and disaster recovery procedures.

### 3. Start Development Server
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000).

### 4. Lint, Typecheck & Production Build
```bash
npm run lint
npx tsc --noEmit
npm run build
npm run start
```
