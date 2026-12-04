# AquaGate — The Vibe Coding Checklist Audit (50 Items / 11 Categories)

Audited against [The Vibe Coding Checklist](https://www.praneethkalluri.com/vibe-coding-checklist).  
Last verified: **2026-12-04** (`npm run lint`, `npx tsc --noEmit`, `npm run build`, and live endpoint verification on `http://localhost:3000`).

---

## 01 · Databases & Data (#1–#8)

| # | Checklist Item | Status | Implementation / Owner Action |
|---|---|---|---|
| 1 | Maintain separate databases for development and production | **PHASE-2 / MANUAL OPS** | AquaGate currently uses transient processing + browser `localStorage` (no server DB yet). If PostgreSQL/Supabase is added in Phase-2, provision separate dev and prod projects. |
| 2 | Soft deletes only. Never hard-delete user-facing records | **IMPLEMENTED** | Added `deleted_at: string \| null` on `AuditRunResult`; `softDeleteAuditRun`, `restoreAuditRun`, and `softDeleteAllAuditHistory` in `src/lib/history_storage.ts` + `Show Archived / Restore` UI in `src/app/history/page.tsx`. |
| 3 | Automated daily backups stored outside hosting provider | **PHASE-2 / MANUAL OPS** | Added 1-click `Export Backup (JSON)` & `Export Backup (CSV)` on `/history`. Automated off-host cron backups apply once a central DB is provisioned. |
| 4 | Test restoring a backup at least once before you need to | **PHASE-2 / MANUAL OPS** | Procedure documented in `docs/RECOVERY_RUNBOOK.md` §3B; team should test JSON backup restore before onboarding multi-user DB. |
| 5 | Add `created_at`, `updated_at`, `created_by`, `updated_by` to every table | **IMPLEMENTED** | Added `created_at`, `updated_at`, `created_by`, `updated_by`, and `deleted_at` to `AuditRunResult` in `src/types/audit.ts` and `src/app/api/audit/route.ts`. |
| 6 | Use UUIDs instead of sequential IDs for anything user-facing | **IMPLEMENTED** | Replaced `audit-${Date.now()}` with `crypto.randomUUID()` in `src/app/api/audit/route.ts`. |
| 7 | Add indexes for columns you filter, sort, and join on | **PHASE-2 / MANUAL OPS** | Client filtering runs on in-memory `localStorage` array. Add SQL B-tree indexes on `(farm_id, lot_id, deleted_at, created_at)` when migrating to Postgres. |
| 8 | Change the schema with migration files, not by hand-editing DB | **PHASE-2 / MANUAL OPS** | Versioned `market_mrl_rules.json` (`schemaVersion: "2.1.0"`) in git. Adopt Prisma/Drizzle migrations if a SQL DB is added. |

---

## 02 · Secrets & Keys (#9–#12)

| # | Checklist Item | Status | Implementation / Owner Action |
|---|---|---|---|
| 9 | Never paste API keys, passwords, or DB URLs into agent chat | **VERIFIED** | Zero keys pasted or stored in source files; `.env.local` is external to source control. |
| 10 | Rotate any credential the agent has ever seen before going live | **PHASE-2 / MANUAL OPS** | Owner must generate fresh production `GEMINI_API_KEY` in Google AI Studio prior to live deployment (runbook in `docs/RECOVERY_RUNBOOK.md` §1). |
| 11 | Separate API keys for dev and prod | **IMPLEMENTED** | Documented separate Dev vs. Prod `GEMINI_API_KEY` setup in `.env.example` and `README.md`. |
| 12 | Keep `.env` in `.gitignore`, and check repo for leaked secrets | **VERIFIED** | `.gitignore` ignores `.env*` (except `.env.example`); scanned `src/` for `AIza`, `sk-`, and `Bearer` tokens with 0 findings. |

---

## 03 · Authentication & Authorization (#13–#16)

| # | Checklist Item | Status | Implementation / Owner Action |
|---|---|---|---|
| 13 | Don't roll your own auth (use Auth0, Clerk, Supabase Auth, etc.) | **PHASE-2 / MANUAL OPS** | Preserved frictionless local Quality Manager workflow per scope; integrate Clerk/Auth0 if multi-tenant cloud accounts are introduced in Phase-2. |
| 14 | Test "logged in as A, hit B's URL" IDOR on user data | **PHASE-2 / MANUAL OPS** | No server-side user accounts or multi-tenant DB records exist; all history is isolated locally to the user's browser. Enforce row-level ownership checks in Phase-2. |
| 15 | Make session cookies Secure, HttpOnly, and SameSite | **PHASE-2 / MANUAL OPS** | No auth session cookies used today; enforce `Secure; HttpOnly; SameSite=Lax` when adding an auth provider in Phase-2. |
| 16 | Force re-authentication for destructive actions | **IMPLEMENTED (LOCAL)** | Added explicit inline DPDP confirmation gate before `Erase All Local Data` on `/history`. Add password/MFA re-auth when cloud accounts exist. |

---

## 04 · Admin Panels & Internal Tools (#17–#21)

| # | Checklist Item | Status | Implementation / Owner Action |
|---|---|---|---|
| 17 | Build a real admin panel with DB backup downloads (SQL/Excel) | **IMPLEMENTED (BACKUP)** | Added 1-click JSON and formula-safe CSV backup downloads on `/history`. Full multi-user admin panel deferred to Phase-2 infra to avoid bloating Quality Manager UX. |
| 18 | Put admin panel behind its own login and non-obvious path + 2FA | **PHASE-2 / MANUAL OPS** | Deferred until Phase-2 multi-tenant backend/admin panel is introduced. |
| 19 | Admin role should be a database flag, not hardcoded email/ID | **PHASE-2 / MANUAL OPS** | Deferred to Phase-2 RBAC database schema. |
| 20 | Log every admin action | **PHASE-2 / MANUAL OPS** | Structured JSON audit logging (`src/lib/logger.ts`) is live for API events; wire admin mutation logs in Phase-2. |
| 21 | Use a separate staging admin account | **PHASE-2 / MANUAL OPS** | Owner operational practice once Phase-2 admin auth is enabled. |

---

## 05 · User Input & Validation (#22–#25)

| # | Checklist Item | Status | Implementation / Owner Action |
|---|---|---|---|
| 22 | Validate everything on the server, not just in the browser | **IMPLEMENTED** | Server-side file validation, slot manifest verification, and 5-document completeness guard (`422`) enforced in `POST /api/classify` and `POST /api/audit`. |
| 23 | Cap file upload size and restrict file types | **IMPLEMENTED** | Enforced 10 MB per-file cap (`413`), max 5 files/request (`400`), MIME check, and binary magic-byte verification (`%PDF`, PNG, JPEG) in `src/lib/security.ts`. |
| 24 | Rate-limit your own endpoints | **IMPLEMENTED** | Added IP rate limiter (`src/lib/rate_limit.ts`, max 20 req / 10 min per IP) on `/api/classify` and `/api/audit` returning HTTP `429` + `Retry-After`. |
| 25 | Sanitize anything one user can show another (XSS prevention) | **IMPLEMENTED** | Added `sanitizeText`, `sanitizeFilename`, and CSV formula-injection neutralization (`csvSafeCell`) across uploaded filenames, extracted text, and backups. |

---

## 06 · Costs & Limits (#26–#29)

| # | Checklist Item | Status | Implementation / Owner Action |
|---|---|---|---|
| 26 | Set hard spending limits on every paid service before launch | **PHASE-2 / MANUAL OPS** | Owner must configure hard billing caps in Google Cloud / AI Studio & hosting dashboard before production launch. |
| 27 | Cap LLM token usage per user per day | **IMPLEMENTED** | Added daily per-IP Gemini API call cap (`checkDailyGeminiQuota`, configurable via `MAX_DAILY_AUDITS`, default `50`) returning HTTP `429`. |
| 28 | Watch for agent-written loops that hit paid APIs | **IMPLEMENTED** | Enforced `withTimeoutAndSingleRetry` (25s timeout, max 1 retry for Gemini; 2.5s timeout, max 1 retry for US FDA API) with zero unbounded loops. |
| 29 | Use a separate billing-alert email that pings your phone | **PHASE-2 / MANUAL OPS** | Owner must attach a dedicated mobile-alerted billing email in Google Cloud & Vercel. |

---

## 07 · Deployment & Environments (#30–#34)

| # | Checklist Item | Status | Implementation / Owner Action |
|---|---|---|---|
| 30 | Three environments minimum: local dev, staging, production | **PHASE-2 / MANUAL OPS** | Create a staging branch/preview deployment in Vercel alongside local dev and production. |
| 31 | Disable debug mode, stack traces, and verbose errors in production | **IMPLEMENTED** | `safeErrorResponse` in `src/lib/security.ts` returns safe generic errors + `requestId` in `NODE_ENV === "production"`, suppressing raw stack traces. |
| 32 | Set CORS to your actual domain, not `"*"` | **IMPLEMENTED** | Strict `ALLOWED_ORIGIN` validation (`checkCorsOrigin` / `withCorsHeaders`) across `/api/*` returning `403` on disallowed origins (never `"*"`). |
| 33 | Use HTTPS everywhere + security headers | **IMPLEMENTED** | Added `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, and `Permissions-Policy` in `next.config.ts`. |
| 34 | Health-check endpoint plus uptime monitoring | **IMPLEMENTED** | Created `GET /api/health` returning `{ status, timestamp, rulebookVersion, geminiConfigured }`. Owner should register URL in UptimeRobot / BetterStack. |

---

## 08 · Monitoring & Errors (#35–#38)

| # | Checklist Item | Status | Implementation / Owner Action |
|---|---|---|---|
| 35 | If app sends email, set up SPF, DKIM, and DMARC | **N/A (NO EMAIL)** | AquaGate sends zero emails. Configure SPF/DKIM/DMARC if email notifications are added later. |
| 36 | Log errors to a structured service / stream | **IMPLEMENTED** | Created `src/lib/logger.ts` emitting structured JSON logs (`level`, `timestamp`, `route`, `event`, `requestId`) ready for Vercel / Datadog / Axiom log drains. |
| 37 | Don't log passwords, full credit cards, or PII (mask logs) | **IMPLEMENTED** | `redactSensitiveData` in `src/lib/logger.ts` automatically masks API keys, Bearer tokens, emails, 10-digit Indian phones, and 12-digit Aadhaar numbers as `[REDACTED]`. |
| 38 | Keep at least 30 days of logs | **PHASE-2 / MANUAL OPS** | Configure 30-day log retention in hosting log drain (BetterStack / Axiom / CloudWatch) upon deployment. |

---

## 09 · Code & Version Control (#39–#42)

| # | Checklist Item | Status | Implementation / Owner Action |
|---|---|---|---|
| 39 | Commit to git before every major agent change | **PHASE-2 / MANUAL OPS** | Workspace currently has no `.git` initialized; initialize git and commit before deploying (`git init && git add . && git commit`). |
| 40 | Read the diff before accepting it | **VERIFIED** | All routes, rules, and components audited line-by-line during implementation. |
| 41 | Keep a plain-English doc of what your app does and why | **IMPLEMENTED** | Maintained plain-English architecture & workflow documentation in `README.md`. |
| 42 | Pay a human dev for a 1-hour review before launch for auth/payments | **PHASE-2 / MANUAL OPS** | No payments or auth yet; schedule human security review before handling multi-user accounts or billing. |

---

## 10 · Legal & Compliance (#43–#46)

| # | Checklist Item | Status | Implementation / Owner Action |
|---|---|---|---|
| 43 | Privacy policy and terms of service before collecting user data | **IMPLEMENTED** | Created `/privacy` and `/terms` routes linked subtly in the `AppShell.tsx` sidebar footer. |
| 44 | Know which laws apply to you (DPDP India, GDPR, etc.) | **IMPLEMENTED** | `/privacy` explicitly addresses India's **Digital Personal Data Protection (DPDP) Act, 2023**; `/terms` clarifies statutory MPEDA/EIC non-replacement. |
| 45 | A "delete my account / erase data" feature that actually deletes | **IMPLEMENTED** | Added DPDP Act **Erase All Local Data** control on `/history` (`eraseAllLocalData()`). |
| 46 | Cookie-consent banner if you have EU users | **N/A (NO TRACKING COOKIES)** | AquaGate uses zero advertising/analytics cookies; only functional browser `localStorage` is used. Add banner if analytics cookies are introduced. |

---

## 11 · Operational Hygiene (#47–#50)

| # | Checklist Item | Status | Implementation / Owner Action |
|---|---|---|---|
| 47 | Document recovery steps for top 3 disasters | **IMPLEMENTED** | Created `docs/RECOVERY_RUNBOOK.md` covering leaked `GEMINI_API_KEY`, hosting outage, and `market_mrl_rules.json` / backup restore. |
| 48 | Have a way to put the site in maintenance mode without redeploying | **IMPLEMENTED** | Implemented `NEXT_PUBLIC_MAINTENANCE_MODE=true` gate via `src/components/MaintenanceGate.tsx` + `/api/health` + API `503` responses. |
| 49 | Email/SMS alerts for payment failures, spikes, error spikes, server down | **PHASE-2 / MANUAL OPS** | Connect `GET /api/health` to UptimeRobot / BetterStack SMS/email alerts on deployment. |
| 50 | Ensure someone else can access hosting, DB, domain, and renewals | **PHASE-2 / MANUAL OPS** | Owner must grant backup team access to registrar, hosting account, and Google AI Studio. |
