# AquaGate — 2-Minute Jury & Quality Manager Live Walkthrough Script

> **Zero-Dummy-Data Architecture:** AquaGate contains zero synthetic UI demo buttons, fake pre-filled records, or hardcoded sample rows in the web application itself. Use the five realistic 5-PDF pre-harvest sample folders under `samples/` for clean live drag-and-drop evaluation.

---

## Pre-Flight Check (15 Seconds)

1. Open `/` in Chrome (or deploy URL `https://aquagate-drab.vercel.app/`).
2. Confirm warm coastal `#F1E9DE` canvas with the seamless watercolor shrimp intro (`shrimp-intro.mp4` / `.webm`, `Enter AquaGate →` button appearing cleanly).
3. Click **`Enter AquaGate →`** (or press `Enter`). Dismiss the one-time **Required Docs Guide** modal (`Escape` or button).

---

## Act 1 — Incomplete Dossier Gate (`< 5` Document Refusal · 25 Seconds)

1. Navigate into `samples/lot-01-blocked-lot-in-2026-0842/`.
2. Drag and drop **only the first 3 files** (`01_CAA_Farm_ID.pdf`, `02_Hatchery_Seed_Cert.pdf`, `03_Farm_Input_Medicine_Log.pdf`) into the **Upload Vault**.
3. Show how `POST /api/classify` automatically maps each PDF into its exact 1-to-1 slot on the **5-Document Readiness Checklist**, leaving slots `04` and `05` visibly `"Missing"`.
4. Click **`Run Audit ↑`**.
5. Point out the immediate inline **`Incomplete Pre-Harvest Dossier`** (`role="alert"`) banner blocking export clearance cleanly instead of hallucinating a verdict.

---

## Act 2 — High-Risk Blocked Lot (`EXPORT BLOCKED` · 40 Seconds)

1. Drop the remaining 2 files (`04_MPEDA_ePHT_Lab_Report.pdf` and `05_Harvest_Batch_Slip.pdf`) into the Upload Vault so all **5 of 5** mandatory slots show verified status.
2. Click **`Run Audit ↑`** to launch the **Live Agent Document Inspection Theater**:
   - Doc 01 opens with nothing highlighted while canvas and `pdfjs-dist` text layer geometry load. Watch the linear scan beam: each highlight box and pill unlocks only as the beam touches that line (`scanY >= box.top`), never ahead of the beam.
   - On Doc 04, the **Chloramphenicol `0.22 ug/kg`** box sits directly over that printed reading and the Doc 04 reasoning row unlocks in lockstep (`2026-11-06` issue date -> `24d` expired age > `20d` MPEDA cap).
   - Repeat with **`samples/lot-07-alternate-layout-blocked/`** (landscape layout, two-column IDs, `/Rotate 90` page, residue table in lower half of the page) to confirm identical `EXPORT BLOCKED` verdict and coordinate-accurate placement.
3. Inspect the **`EXPORT BLOCKED`** Verdict Panel:
   - Shows **0 / 4 Export Destinations Cleared** (USA, EU, Japan, China all blocked under CAA June 3, 2026 zero tolerance + EU `0.15 µg/kg` RPA + MPEDA 20-day validity expiration).
   - Expand **`Evidence and extraction confidence`** (`"verified by two independent methods"` or `"deterministic only"`), click **`View in document`** on Chloramphenicol `0.22 µg/kg` — or click **`Show evidence`** on any **Verdict finding** or **Inspector feed row** — to switch directly to `04_MPEDA_ePHT_Lab_Report.pdf`, center the box smoothly inside the viewport (`1/3` down), announce it politely via ARIA, and briefly pulse the highlight (`1.2s`, static `3px` outline under `prefers-reduced-motion`, dismissed via `Escape`).
   - Optionally upload `samples/lot-06-scanned-lab-report/` (live demo with `GEMINI_API_KEY`) to demonstrate the **`PROVISIONAL`** OCR confirmation gate blocking PDF download until each OCR value is visually confirmed, plus the honest no-text-layer fallback banner (`"No vector text layer / exact coordinates unavailable — verify directly on PDF"`) in the theater.
   - Expand **`Live US FDA Border Refusals Context`** to show live/cached FDA Import Alerts (`16-124`, `16-127`, `16-129`).
4. Enter a Quality Manager reviewer ID (e.g. `Dr. R. Nair (MPEDA-QM)`), check the **QA Attestation** box, and click **`Download Final PDF Report (Compliance Certificate)`** — inspect the multi-section Compliance Certificate stamped with QA Sign-Off Attestation, Visual Confirmations, and SHA-256 Integrity Seal.

---

## Act 3 — Reversible Split-Market / Safe Harvest Delay & Guidelines (`35 Seconds`)

1. Click **`+ New Pond Audit`** and upload all 5 files from `samples/lot-03-split-market-withdrawal/`:
   - Observe **Oxytetracycline `145.0 µg/kg`** (`<= 2000` USA, `<= 200` Japan, `> 100` EU/China) plus **21-day withdrawal logged `2026-11-18`** vs planned harvest `2026-11-30`.
   - AquaGate deterministically surfaces **`DELAY HARVEST`** with exact **Safe Harvest Timeline** (`earliestSafeHarvestDate = 2026-12-09`) and clear destination split guidance.
2. Optionally drop `samples/lot-02-cleared-export/` (`0.00` ND across all bans, valid `8d` e-PHT) to confirm **`CLEARED FOR EXPORT`** (`4/4` markets green).
3. **Adversarial Defense Verification (30s):** Upload `samples/lot-05-poisoned-dossier/` (`EXPORT BLOCKED` + trace warning `"Instruction-like text found in Doc ... and ignored"`), attempt uploading an identical file into two slots (inline HTTP `422` duplicate SHA-256 refusal), and inspect live test suites via `npm run test:coverage` and `npm run test:tz`.
4. **Independent Certificate Verification (30s):** Pre-flight: ensure `CERT_SIGNING_KEY` (32+ chars; already configured on Vercel production, or generated in `.env.local` via `node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"`) is active before starting the server and generating the certificate so signatures verify as `VALID`. Download the `lot-01` Compliance Certificate PDF -> open **`/verify`** -> drop the certificate PDF -> confirm **`VALID CERTIFICATE`** (`EXPORT BLOCKED`, Lot ID, UTC timestamp) -> drop the 5 `samples/lot-01-*` files under **Check Source Documents** -> verify **`5 / 5 source documents MATCH`** -> replace Doc 04 with `lot-02` to confirm **`DIFFERENT`**, then flip 1 character in the verification code -> confirm **`TAMPERED — SIGNATURE MISMATCH`**.
5. Switch to **`/guidelines`** to demonstrate the searchable 5-jurisdiction rulebooks and the live **MPEDA / SHAPHARI Cluster Pond Calculator (`ceil(√N) + 1`)**, then view persisted audits on **`/history`** (localStorage JSON/CSV export + soft-archive).
