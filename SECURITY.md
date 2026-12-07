# Security Policy

## Supported Versions

| Version | Branch | Support Status |
| :--- | :--- | :--- |
| `0.1.x` | `main` | Actively maintained |

## Security Architecture & Controls

- **Zero Server-Side Document Persistence (DPDP Act 2023):** Uploaded PDFs and images are processed purely in server request memory and never stored to disk or third-party databases. Browser audit history lives locally in `localStorage` with built-in JSON/CSV export (spreadsheet formula injection escaped) and one-click local erasure controls.
- **Upload Verification:** Every multipart upload undergoes binary magic-byte inspection (`%PDF-`, PNG `89 50 4E 47 0D 0A 1A 0A`, JPEG `FF D8 FF`), per-file `10 MB` cap, aggregate `4.2 MB` payload ceiling (`HTTP 413`), and path-traversal sanitization (`src/lib/security/security.ts`).
- **Prompt Injection Defense & Zero-Fabrication Gate:** Extracted untrusted document text is enclosed in sanitized `<UNTRUSTED_DOCUMENT_TEXT>` fences before reaching Gemini 2.5 Flash; every numeric analyte, unit conversion, 20-day e-PHT check, and withdrawal timeline is deterministically cross-checked in TypeScript. Image-only Doc 04 lab reports return `HTTP 422` when unreadable rather than fabricating `0.00 µg/kg` or `PASS`.
- **Transport, CORS, Rate Limiting & Log Redaction:** Production responses emit `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Permissions-Policy`, and `Referrer-Policy`. Sliding-window rate limiters (`20 req / 10 min`) and daily AI quotas (`DAILY_GEMINI_CAP`) guard `/api/audit` and `/api/classify`; API keys, Bearer tokens, phone numbers, Aadhaar numbers, and GPS coordinates are automatically redacted from structured server logs (`src/lib/security/logger.ts`).
- **Continuous Security Verification:** Protected by GitHub CodeQL static analysis, `gitleaks` secret scanning, `npm audit --audit-level=high` (`0` vulnerabilities), and Vitest security/route tests (`tests/security-api-routes.test.ts`).

## Reporting a Vulnerability

Please **do not open public GitHub issues** for unpatched security vulnerabilities or exposed credentials.

Report suspected security flaws responsibly via GitHub's private Security Advisory tab (`https://github.com/Mohith-1210/Aquagate/security/advisories/new`) or by opening an issue marked strictly for maintainer triage without exploit payloads or secrets. Include affected routes/files, reproduction steps, and potential impact; validated fixes are prioritized cleanly ahead of deployment.
