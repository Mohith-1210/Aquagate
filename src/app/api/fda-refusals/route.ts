import { NextResponse } from "next/server";
import { getLiveFdaRefusals } from "@/lib/compliance/fda-client";
import { logger } from "@/lib/security/logger";
import {
  checkCorsOrigin,
  corsOptionsResponse,
  createRequestId,
  withCorsHeaders,
} from "@/lib/security/security";

/** Handles CORS preflight requests for `/api/fda-refusals`. */
export function OPTIONS(request: Request) {
  return corsOptionsResponse(request);
}

/**
 * Returns live or cached US FDA Import Refusals (IA 16-124 / 16-127 / 16-129)
 * using the shared 15-minute TTL cache client (`@/lib/compliance/fda-client`).
 */
export async function GET(request: Request) {
  const requestId = createRequestId();
  const route = "/api/fda-refusals";

  const cors = checkCorsOrigin(request);
  if (!cors.allowed) {
    return NextResponse.json({ error: "Origin not allowed", requestId }, { status: 403 });
  }

  const payload = await getLiveFdaRefusals(5);
  logger.info(route, payload.source === "live-fda-api" ? "fda_api_ok" : "fda_fallback_served", requestId, {
    source: payload.source,
  });

  return withCorsHeaders(NextResponse.json(payload), request);
}
