# AquaGate — Autonomous Pre-Harvest Antibiotic-Residue & MPEDA/SHAPHARI Export-Lot Compliance Gate

> *Verified before the net hits the water.*  
> **Live Demo:** [aquagate-drab.vercel.app](https://aquagate-drab.vercel.app)  
> **Repository:** [github.com/Mohith-1210/Aquagate](https://github.com/Mohith-1210/Aquagate)

---

## Overview

**AquaGate** is a pre-harvest export compliance gate for aquaculture exporters and seafood Quality Managers. Before harvesting a shrimp pond lot, Quality Managers drop or folder-upload their five mandatory regulatory documents into `/audit`. AquaGate runs a strict **4-Agent Verification Pipeline** that separates AI document extraction from deterministic legal MRL evaluation, catches cross-document inconsistencies or expired MPEDA e-PHT certificates, and computes export eligibility across **USA (FDA)**, **EU (EFSA)**, **Japan (MHLW)**, and **China (GACC)**.

---

## 4-Agent Verification Pipeline

1. **Agent 1 — Document Extractor (`unpdf` + `Gemini 2.5 Flash`)**  
   Decompresses digital PDFs locally via `unpdf` with deterministic multi-line table & wrapped-date normalization (`src/lib/deterministic-parser.ts`), falling back seamlessly to `gemini-2.5-flash` (`@google/genai`) OCR for scanned PDFs and camera images. Extracts Farm ID, pond unit, species, hatchery details, veterinary inputs, residue readings (`µg/kg` normalized), and dates.

2. **Agent 2 — Deterministic MRL Rule-Checker + Live US FDA Import Refusals API**  
   Evaluates normalized chemical concentrations (`µg/kg`) in pure TypeScript (`src/lib/compliance-engine.ts`) against India CAA's **75 banned aquaculture drugs** and exact regulatory thresholds for **USA**, **EU**, **Japan**, and **China** (`src/rules/market_mrl_rules.json`), enriched with live US FDA Import Refusals API intelligence (`/api/fda-refusals` + `src/rules/fda_refusals_fallback.json`).

3. **Agent 3 — Cross-Document Integrity & Safe Harvest Calculator**  
   Cross-verifies MPEDA/CAA Farm IDs, Pond IDs, Lot Reference IDs, species, and dates across all 5 documents (`src/lib/integrity-engine.ts`), enforces the MPEDA **20-day e-PHT certificate validity cap**, flags chronological mismatches, and computes safe antibiotic withdrawal harvest dates.

4. **Agent 4 — Live PDF Inspection Theater & `jsPDF` Compliance Certificate**  
   Streams live inspection steps into `/audit`, renders pass/fail market scorecards with MRL gauges and prevented rejection loss estimates, builds an audit-ready PDF Compliance Certificate via `jsPDF` (`src/lib/report-pdf.ts`), and persists redacted audit history locally in `localStorage` (`/history`).

---

## Mandatory 5-Document Export Dossier

| Slot | Document Record | Purpose |
| --- | --- | --- |
| **01** | CAA Farm Registration Certificate | Verifies active Farm ID, pond allocation, and species |
| **02** | Hatchery Seed PCR Certificate | Verifies SPF stock source and stocking chronology |
| **03** | Farm Input & Medicine Log | Screens pond treatments & withdrawal compliance |
| **04** | MPEDA e-PHT Lab Test Report | Parses LC-MS/MS residue table & e-PHT issue age (`≤ 20d`) |
| **05** | Harvest Batch Dispatch Slip | Confirms target harvest date, lot ID, and biomass (`MT`) |

---

## Local Setup Guide

### 1. Clone & Install
```bash
git clone https://github.com/Mohith-1210/Aquagate.git
cd Aquagate
npm install
```
*(On Windows PowerShell where `npm.ps1` execution policies apply, use `npm.cmd install`.)*

### 2. Configure Environment Variables
Copy `.env.example` to `.env.local` and set your Google AI Studio key (`GEMINI_API_KEY`):
```bash
cp .env.example .env.local
```
Open `.env.local` and update:
```env
GEMINI_API_KEY=your_google_ai_studio_api_key_here
```

### 3. Verify Deterministic Audit Engine
```bash
npm run test:audit
```
Confirms compressed PDF decompression (`unpdf`), multi-line ReportLab residue parsing, MPEDA e-PHT expiry gates, safe harvest withdrawal math, and 4-market routing (`3/3 PASS`).

### 4. Start the Application
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) to view the animated watercolor splash intro and enter `/audit`.

### 5. Typecheck, Lint & Production Build
```bash
npx tsc --noEmit
npm run lint
npm run build
```

---

## Key Routes & Endpoints

* `/` — Full-viewport watercolor splash screen & entry gate
* `/audit` — Drag-and-drop / folder-upload dossier vault, 4-Agent Theater & PDF export
* `/guidelines` — Jurisdiction MRL tables + live US FDA Shrimp Import Refusals monitor
* `/history` — Local audit archive with JSON/CSV backup & soft-delete restore
* `/api/classify` · `/api/audit` · `/api/fda-refusals` · `/api/health` — Backend App Router endpoints
