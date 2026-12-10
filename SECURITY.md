# Security Policy

## Supported Versions

| Version | Branch | Support Status |
| :--- | :--- | :--- |
| `0.1.x` | `main` | Actively maintained |

## Security Architecture & Controls

- **Zero Server-Side Document Persistence (DPDP Act 2023):** Uploaded PDFs and images are processed purely in server request memory and never stored to disk or third-party databases. Browser audit history lives locally in `localStorage` with built-in JSON/CSV export (spreadsheet formula injection escaped) and one-click local erasure controls.
- **Upload & Adversarial PDF Verification:** Every multipart upload undergoes binary magic-byte inspection (`%PDF-`, PNG `89 50 4E 47 0D 0A 1A 0A`, JPEG `FF D8 FF`), per-file `10 MB` cap, aggregate `4.2 MB` payload ceiling (`HTTP 413`), and path-traversal sanitization (`src/lib/security/security.ts`). Before extraction, `src/lib/security/pdf-guards.ts` rejects encrypted PDFs (`/Encrypt`), active script/launch containers (`/JavaScript`, `/JS`, `/Launch`, `/EmbeddedFile`, `/RichMedia`), truncated/polyglot PDFs missing `%%EOF`, and identical SHA-256 uploads across distinct slots with explicit `HTTP 422` refusals, while Tier-1 extraction enforces `10 s` timeout, `50`-page, and `2 MB` extracted-text ceilings and filters `<2 pt` / off-page hidden text items. Note: best-effort byte scanning inspects uncompressed structural markers; compressed object streams (`/ObjStm`) cannot be inspected prior to decompression.
- **Unicode Normalization, Prompt Injection Defense & Zero-Fabrication Gate:** `src/lib/extraction/text-normalizer.ts` applies NFKC normalization, strips zero-width/bidi controls (`U+200B..U+200F`, `U+202A..U+202E`, `U+2060`, `U+FEFF`), folds Cyrillic/Greek drug lookalikes strictly during matcher passes (never mutating display snippets), normalizes decimal commas and scientific notation (`2.2E-1`), rejects ambiguous qualifiers (`BDL`, `trace`, `<MRL`, `below detection limit`, `inconclusive`) with `HTTP 422`, and strips instruction-like prompt-injection directives before sending `<UNTRUSTED_DOCUMENT_TEXT>` to Gemini 2.5 Flash while logging traceability warnings. All MRL math, UTC 20-day e-PHT arithmetic, and withdrawal timelines stay purely deterministic in TypeScript.
- **Transport, CORS, Rate Limiting & Log Redaction:** Production responses emit `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Permissions-Policy`, and `Referrer-Policy`. Sliding-window rate limiters (`20 req / 10 min`) and daily AI quotas (`DAILY_GEMINI_CAP`) guard `/api/audit` and `/api/classify`; API keys, Bearer tokens, phone numbers, Aadhaar numbers, and GPS coordinates are automatically redacted from structured server logs (`src/lib/security/logger.ts`).
- **Continuous Security Verification:** Protected by GitHub CodeQL static analysis, `gitleaks` secret scanning, `npm audit --audit-level=high` (`0` vulnerabilities), and Vitest security/route tests (`tests/security-api-routes.test.ts`).

## Reporting a Vulnerability

Please **do not open public GitHub issues** containing vulnerability details, affected routes/files, reproduction steps, exploit payloads, or exposed credentials.

Report suspected security flaws strictly through GitHub's private Security Advisory workflow (`https://github.com/Mohith-1210/Aquagate/security/advisories/new`) with affected files, reproduction steps, and impact. If private advisories are unavailable for any reason, open a minimal issue requesting only a private maintainer contact without including any vulnerability details. Validated fixes are prioritized ahead of deployment.
