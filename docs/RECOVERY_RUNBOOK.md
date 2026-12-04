# AquaGate Disaster Recovery Runbook

> Reference: **The Vibe Coding Checklist #47 & #48** — Recovery procedures for AquaGate's top 3 operational disasters plus zero-redeploy maintenance toggling.

---

## 0. Emergency Maintenance Mode (Zero Redeploy)

To pause all user traffic and API processing immediately without pushing code:
1. Open your hosting provider environment variables (e.g., **Vercel → Project Settings → Environment Variables**).
2. Set `NEXT_PUBLIC_MAINTENANCE_MODE=true`.
3. Every UI route renders the coastal-editorial Maintenance screen (`src/components/MaintenanceGate.tsx`), `/api/health` returns HTTP `503` (`{ status: "maintenance" }`), and `/api/classify` & `/api/audit` return HTTP `503`.
4. Set `NEXT_PUBLIC_MAINTENANCE_MODE=false` once maintenance finishes.

---

## 1. Disaster 1: Leaked `GEMINI_API_KEY`

**Symptoms:** Unexpected Google AI Studio billing/quota spike, key found in logs/screenshots/chat history, or unauthorized API usage.

**Immediate Recovery Steps:**
1. **Enable Maintenance Mode (optional if abuse affects availability):** Set `NEXT_PUBLIC_MAINTENANCE_MODE=true`.
2. **Revoke Compromised Key:** Open **Google AI Studio → API Keys** (`https://aistudio.google.com/apikey`), locate the compromised key, and **Delete / Revoke** it immediately.
3. **Issue Separate Replacement Key:** Create a brand-new key scoped strictly for the affected environment (keep **Dev** and **Prod** keys strictly separated).
4. **Update Hosting Secrets:** Replace `GEMINI_API_KEY` in Vercel / hosting environment variables (never commit to git or `.env.example`).
5. **Verify Health & Logs:** Hit `GET /api/health` (`geminiConfigured: true`), run a 5-document smoke audit, and inspect server logs (`src/lib/logger.ts`) to confirm normal traffic and `[REDACTED]` secret masking.

---

## 2. Disaster 2: Hosting / Vercel Outage

**Symptoms:** `GET /api/health` returns `5xx` or times out in UptimeRobot / BetterStack monitoring.

**Immediate Recovery Steps:**
1. **Confirm Upstream Status:** Check `https://www.vercel-status.com` (or your active host status page).
2. **Failover Deploy (if outage > 15 minutes):**
   - Pull clean repository source on a secondary Node 20+ host or alternate cloud provider (e.g., Railway / Render / Cloud Run).
   - Set environment variables: `GEMINI_API_KEY`, `ALLOWED_ORIGIN`, `MAX_DAILY_AUDITS`, `NEXT_PUBLIC_MAINTENANCE_MODE=false`.
   - Run:
     ```bash
     npm ci
     npm run build
     npm run start
     ```
3. **DNS Cutover:** Point the production domain DNS `CNAME` / `A` record to the healthy standby deployment and confirm `GET /api/health` returns HTTP `200` over HTTPS.
4. **User Impact Note:** Because AquaGate stores Audit History locally in each Quality Manager's browser (`localStorage`), no server database is lost during a stateless hosting outage.

---

## 3. Disaster 3: Corrupted `market_mrl_rules.json` or Local Storage Backup Restore

**Symptoms:** Deterministic MRL checks fail schema expectations, build fails JSON import, or a Quality Manager accidentally loses/archives local browser records.

### A. Restoring `src/rules/market_mrl_rules.json` (or `fda_refusals_fallback.json`)
1. Toggle `NEXT_PUBLIC_MAINTENANCE_MODE=true`.
2. Inspect `git diff src/rules/market_mrl_rules.json` and revert to the last known good git commit (`git checkout <good-sha> -- src/rules/market_mrl_rules.json`).
3. Verify schema integrity locally:
   ```bash
   npx tsc --noEmit
   npm run build
   ```
4. Deploy and confirm `GET /api/health` returns `{ "status": "ok", "rulebookVersion": "2.1.0" }`.
5. Set `NEXT_PUBLIC_MAINTENANCE_MODE=false`.

### B. Restoring Quality Manager Audit History from Backup
1. If records were **soft-deleted (`Archive`)**, open **`/history`** and click **`Show Archived (N)`** → **`Restore`** on any record (clears `deleted_at`).
2. If a browser profile was cleared or migrated, locate the user's downloaded **`aquagate_backup_YYYY-MM-DD.json`** export file (generated via **`Export Backup (JSON)`** on `/history`) and re-import `payload.records` into `localStorage["aquagate_audit_history_v1"]` or archive the exported CSV/JSON directly for compliance audits.
