# Contributing to AquaGate

Thank you for helping improve **AquaGate**, the pre-harvest aquaculture export compliance auditor.

## Prerequisites

- **Node.js:** `>= 22` (pinned in `.nvmrc` to `22`; verified on Node `22` CI and Node `26` locally)
- **npm:** `>= 10`
- **Browsers:** Chromium (`npx playwright install chromium`) for end-to-end and WCAG 2.2 AA verification

## Local Setup

```bash
git clone https://github.com/Mohith-1210/Aquagate.git
cd Aquagate
npm install
cp .env.example .env.local   # Optional: add GEMINI_API_KEY for multimodal OCR; runs deterministically without it
npm run dev
```

Generate deterministic PDF sample dossiers (`samples/lot-01-*` through `samples/lot-05-*`) at any time:

```bash
npm run samples:generate
```

## Required Quality & Verification Gates

Every pull request must pass all local checks and GitHub Actions CI workflows before merge:

```bash
npm run format:check
npm run typecheck
npm run lint
npm run test:coverage
npm run build
npm run test:e2e
```

## Engineering Standards & Review Expectations

- **Deterministic Domain Boundary:** Keep LLM usage strictly confined to extraction and OCR (`src/lib/extraction/gemini-ocr-client.ts`). All compliance rules, unit normalization, MRL checks, 20-day MPEDA e-PHT arithmetic, and withdrawal offsets live deterministically in `src/lib/compliance/` and `src/lib/extraction/analyte-parser.ts`.
- **Complexity & Size Limits:** All `src/**/*.{ts,tsx}` modules enforce `complexity <= 15`, `max-params <= 4`, `max-depth <= 3`, and `max-lines <= 400` (excluding blank lines and comments) via `eslint.config.mjs`.
- **Zero Synthetic UI Demo State:** Do not add sample-fill buttons, mock uploads, or hardcoded history rows to production UI screens; place reproducible evaluation packs under `samples/` via `scripts/gen-samples.mjs`.
- **Accessibility Conformance:** Interactive Playwright changes must retain `0` `@axe-core/playwright` violations against `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, and `wcag22aa`.
- **Branch & PR Hygiene:** Work on a short-lived feature branch, pass all CI + CodeQL + CodeRabbit checks, and merge cleanly into `main` using conventional commits.
