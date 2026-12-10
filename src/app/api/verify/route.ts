import { NextResponse } from "next/server";
import { guardMutationRouteRequest } from "@/lib/security/api-guards";
import { verifyCertificateCode } from "@/lib/security/certificate-signing";
import { getServerEnv } from "@/lib/security/env";
import { logger } from "@/lib/security/logger";
import { VerifyCertificateRequestSchema } from "@/lib/security/schemas";
import {
  corsOptionsResponse,
  createRequestId,
  safeErrorResponse,
  withCorsHeaders,
} from "@/lib/security/security";

/** Handles CORS preflight requests for `/api/verify`. */
export function OPTIONS(request: Request) {
  return corsOptionsResponse(request);
}

/**
 * Verifies an AquaGate verification code using constant-time HMAC-SHA256 verification.
 * Returns summary details strictly when the cryptographic signature matches (`VALID`).
 */
export async function POST(request: Request) {
  const requestId = createRequestId();
  const route = "/api/verify";
  const guard = guardMutationRouteRequest({
    request,
    route,
    requestId,
    rateKeyPrefix: "verify",
    rateLimitMessage: "Rate limit exceeded. Please wait before verifying another certificate.",
  });
  if (guard.failure) return guard.failure;

  try {
    const body = (await request.json()) as unknown;
    const parsed = VerifyCertificateRequestSchema.safeParse(body);
    if (!parsed.success) {
      return withCorsHeaders(
        NextResponse.json({ error: "Invalid verification code payload.", requestId }, { status: 400 }),
        request
      );
    }

    const { certSigningKey } = getServerEnv();
    const outcome = verifyCertificateCode(parsed.data.code, certSigningKey);
    logger.info(route, "certificate_verified", requestId, { status: outcome.status });
    return withCorsHeaders(NextResponse.json(outcome), request);
  } catch (err) {
    return safeErrorResponse({ route, requestId }, err, 400, request);
  }
}
