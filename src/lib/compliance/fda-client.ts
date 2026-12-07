import fdaFallback from "@/data/fda-refusals-fallback.json";
import rules from "@/data/regulatory-rules.json";
import { logger } from "@/lib/security/logger";
import type { FdaRefusalEntry, FdaRefusalsContext } from "@/types/audit";

const LIVE_CACHE_TTL_MS = 15 * 60 * 1000;
const FALLBACK_CACHE_TTL_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 4000;

interface CachedFdaEntry {
  expiresAt: number;
  context: FdaRefusalsContext;
}

let inMemoryFdaCache: CachedFdaEntry | null = null;

type UnknownRow = Record<string, unknown>;

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function buildFallbackContext(checkedAt = fdaFallback.cachedAt, limit = 3): FdaRefusalsContext {
  return {
    source: "local-fallback-cache",
    sourceLabel: `FDA Import Refusals Offline Cache (${fdaFallback.cachedAt})`,
    checkedAt,
    activeAlerts: fdaFallback.activeAlerts.map((a) => a.importAlert),
    recentRefusals: fdaFallback.recentRefusals.slice(0, Math.max(1, limit)),
  };
}

function extractFdaResultRows(payload: unknown): UnknownRow[] {
  if (typeof payload !== "object" || payload === null) return [];
  const candidate = payload as { result?: unknown; Result?: unknown };
  const rawList = Array.isArray(candidate.result)
    ? candidate.result
    : Array.isArray(candidate.Result)
      ? candidate.Result
      : null;
  if (!rawList) return [];
  return rawList.filter((entry): entry is UnknownRow => typeof entry === "object" && entry !== null);
}

/**
 * Normalizes FDA Import Refusals API rows using the documented OASIS fields
 * (`ProductCodeDescription`, `RefusalCharges`, `CountryName`, `RefusalDate`).
 * Rejects incomplete rows missing product description, charges, or refusal date
 * instead of fabricating regulatory facts.
 */
export function normalizeLiveFdaRows(rawRows: UnknownRow[]): FdaRefusalEntry[] {
  const normalized: FdaRefusalEntry[] = [];
  for (const row of rawRows) {
    const product = nonEmptyString(row.ProductCodeDescription);
    const substance = nonEmptyString(row.RefusalCharges);
    const refusalDate = nonEmptyString(row.RefusalDate);

    if (!product || !substance || !refusalDate) continue;

    const origin = nonEmptyString(row.CountryName) ?? "Unknown origin";

    normalized.push({
      importAlert: "FDA-OASIS",
      product,
      substance,
      origin,
      refusalDate,
      action: "Refused Entry · US FDA Data Dashboard",
    });
    if (normalized.length >= 5) break;
  }
  return normalized;
}

/**
 * Queries US FDA Import Refusals via documented `POST` contract
 * (`Content-Type: application/json`, `Authorization-User`, `Authorization-Key`)
 * using documented filters (`CountryName`, `ProductCategory: ["Human Foods"]`)
 * and columns (`ProductCodeDescription`, `RefusalCharges`, `CountryName`, `RefusalDate`).
 * Caches live results for 15 minutes and gracefully falls back to the labeled offline
 * snapshot if credentials are absent, requests fail, or upstream rows are incomplete.
 */
export async function getLiveFdaRefusals(limit = 3): Promise<FdaRefusalsContext> {
  const normalizedLimit = Math.min(10, Math.max(1, Math.floor(limit)));
  const now = Date.now();

  if (inMemoryFdaCache && inMemoryFdaCache.expiresAt > now) {
    return {
      ...inMemoryFdaCache.context,
      recentRefusals: inMemoryFdaCache.context.recentRefusals.slice(0, normalizedLimit),
    };
  }

  const fdaUser = process.env.FDA_DASHBOARD_USER?.trim() ?? "";
  const fdaKey = process.env.FDA_DASHBOARD_KEY?.trim() ?? "";
  const todayStr = new Date().toISOString().slice(0, 10);

  if (!fdaUser || !fdaKey) {
    const fallbackCtx = buildFallbackContext(fdaFallback.cachedAt, 5);
    inMemoryFdaCache = { expiresAt: now + FALLBACK_CACHE_TTL_MS, context: fallbackCtx };
    return {
      ...fallbackCtx,
      recentRefusals: fallbackCtx.recentRefusals.slice(0, normalizedLimit),
    };
  }

  try {
    const response = await fetch(rules.markets.USA.fdaApiUrl, {
      method: "POST",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "Authorization-User": fdaUser,
        "Authorization-Key": fdaKey,
      },
      body: JSON.stringify({
        filters: { CountryName: ["India"], ProductCategory: ["Human Foods"] },
        columns: ["ProductCodeDescription", "RefusalCharges", "CountryName", "RefusalDate"],
        sort: "RefusalDate",
        sortorder: "DESC",
        start: 1,
        rows: 5,
      }),
      cache: "no-store",
    });

    if (response.ok) {
      const parsed: unknown = await response.json();
      const validRows = normalizeLiveFdaRows(extractFdaResultRows(parsed));
      if (validRows.length > 0) {
        const liveContext: FdaRefusalsContext = {
          source: "live-fda-api",
          sourceLabel: "US FDA Data Dashboard API (Live)",
          checkedAt: todayStr,
          activeAlerts: fdaFallback.activeAlerts.map((a) => a.importAlert),
          recentRefusals: validRows,
        };
        inMemoryFdaCache = { expiresAt: now + LIVE_CACHE_TTL_MS, context: liveContext };
        return {
          ...liveContext,
          recentRefusals: validRows.slice(0, normalizedLimit),
        };
      }
      logger.warn("/api/fda-refusals", "fda_api_empty_or_incomplete", "fda-client");
    } else {
      logger.warn("/api/fda-refusals", "fda_api_http_error", "fda-client", {
        status: response.status,
      });
    }
  } catch (err) {
    logger.warn("/api/fda-refusals", "fda_api_request_failed", "fda-client", {
      error: err instanceof Error ? err.message : "unknown_error",
    });
  }

  const fallbackCtx = buildFallbackContext(todayStr, 5);
  inMemoryFdaCache = { expiresAt: now + FALLBACK_CACHE_TTL_MS, context: fallbackCtx };
  return {
    ...fallbackCtx,
    recentRefusals: fallbackCtx.recentRefusals.slice(0, normalizedLimit),
  };
}
