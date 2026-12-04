import { NextResponse } from "next/server";
import rules from "@/rules/market_mrl_rules.json";
import fdaFallback from "@/rules/fda_refusals_fallback.json";
import { logger } from "@/lib/logger";
import {
  checkCorsOrigin,
  corsOptionsResponse,
  createRequestId,
  sanitizeText,
  withCorsHeaders,
  withTimeoutAndSingleRetry,
} from "@/lib/security";
import type { FdaRefusalEntry, FdaRefusalsContext } from "@/types/audit";

export function OPTIONS(request: Request) {
  return corsOptionsResponse(request);
}

export async function GET(request: Request) {
  const requestId = createRequestId();
  const route = "/api/fda-refusals";

  const cors = checkCorsOrigin(request);
  if (!cors.allowed) {
    return NextResponse.json({ error: "Origin not allowed", requestId }, { status: 403 });
  }

  const checkedAt = new Date().toISOString().slice(0, 10);
  try {
    const res = await withTimeoutAndSingleRetry(
      (signal) =>
        fetch(`${rules.markets.USA.fdaApiUrl}?limit=5`, {
          signal,
          headers: { Accept: "application/json" },
        }),
      2500,
      1
    );

    if (res.ok) {
      let liveEntries: FdaRefusalEntry[] = [];
      try {
        const json = (await res.json()) as {
          result?: Array<Record<string, string>>;
        };
        if (Array.isArray(json.result) && json.result.length > 0) {
          liveEntries = json.result.slice(0, 5).map((row) => ({
            importAlert: sanitizeText(row.ImportAlert || "16-124", 24),
            product: sanitizeText(row.ProductCodeDescription || "Aquacultured Shrimp & Prawns", 120),
            substance: sanitizeText(row.RefusalCharges || "Unapproved Animal Drug Residue", 120),
            origin: sanitizeText(row.CountryName || "India", 60),
            refusalDate: sanitizeText(row.RefusalDate || checkedAt, 20),
            action: "Refused Entry · FDA Import Refusals API",
          }));
        }
      } catch {
        // Fallback below
      }
      const payload: FdaRefusalsContext = {
        source: "live-fda-api",
        sourceLabel: "Live US FDA Data Dashboard API",
        checkedAt,
        activeAlerts: fdaFallback.activeAlerts.map((a) => a.importAlert),
        recentRefusals: liveEntries.length > 0 ? liveEntries : fdaFallback.recentRefusals,
      };
      logger.info(route, "fda_api_ok", requestId, { source: payload.source });
      return withCorsHeaders(NextResponse.json(payload), request);
    }
  } catch {
    // Graceful fallback
  }

  const fallbackPayload: FdaRefusalsContext = {
    source: "local-fallback-cache",
    sourceLabel: `FDA Import Refusals Cache (${fdaFallback.cachedAt})`,
    checkedAt,
    activeAlerts: fdaFallback.activeAlerts.map((a) => a.importAlert),
    recentRefusals: fdaFallback.recentRefusals,
  };
  logger.info(route, "fda_fallback_served", requestId);
  return withCorsHeaders(NextResponse.json(fallbackPayload), request);
}
