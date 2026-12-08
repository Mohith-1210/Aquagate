import { NextResponse } from "next/server";
import { getServerEnv } from "@/lib/security/env";
import { logger } from "@/lib/security/logger";
import { checkDailyGeminiQuota, checkRateLimit } from "@/lib/security/rate-limit";
import {
  MAX_FILES_PER_REQUEST,
  checkCorsOrigin,
  getClientIp,
  sanitizeFilename,
  validateDeclaredUploadMetadata,
  validateUploadedFile,
  withCorsHeaders,
} from "@/lib/security/security";

/** Binary-validated multipart upload payload with sanitized filename and magic MIME type. */
export interface ValidatedUploadItem {
  file: File;
  safeName: string;
  buffer: Buffer;
  mimeType: "application/pdf" | "image/png" | "image/jpeg";
}

/** Enforces maintenance mode, CORS origin, and IP sliding-window rate limits uniformly across mutation routes. */
export function guardMutationRouteRequest(params: {
  request: Request;
  route: string;
  requestId: string;
  rateKeyPrefix: string;
  rateLimitMessage: string;
}): { clientIp: string; failure: NextResponse | null } {
  const { request, route, requestId, rateKeyPrefix, rateLimitMessage } = params;
  const clientIp = getClientIp(request);

  if (getServerEnv().maintenanceMode) {
    return {
      clientIp,
      failure: withCorsHeaders(
        NextResponse.json(
          { error: "AquaGate is currently in scheduled maintenance.", requestId },
          { status: 503 }
        ),
        request
      ),
    };
  }

  const cors = checkCorsOrigin(request);
  if (!cors.allowed) {
    logger.warn(route, "cors_rejected", requestId);
    return {
      clientIp,
      failure: NextResponse.json({ error: "Origin not allowed", requestId }, { status: 403 }),
    };
  }

  const rate = checkRateLimit(`${rateKeyPrefix}:${clientIp}`, 20, 10 * 60 * 1000);
  if (!rate.allowed) {
    logger.warn(route, "rate_limited", requestId, { retryAfterSeconds: rate.retryAfterSeconds });
    const res = NextResponse.json({ error: rateLimitMessage, requestId }, { status: 429 });
    res.headers.set("Retry-After", String(rate.retryAfterSeconds));
    return { clientIp, failure: withCorsHeaders(res, request) };
  }

  return { clientIp, failure: null };
}

/** Checks optional per-IP daily Gemini request quota when an AI API key is configured. */
export function enforceDailyAiQuota(params: {
  request: Request;
  route: string;
  requestId: string;
  clientIp: string;
  apiKey: string;
  quotaExceededMessage: string;
}): NextResponse | null {
  const { request, route, requestId, clientIp, apiKey, quotaExceededMessage } = params;
  if (!apiKey) return null;
  const quota = checkDailyGeminiQuota(clientIp);
  if (quota.allowed) return null;

  logger.warn(route, "daily_ai_quota_exceeded", requestId, { limit: quota.limit });
  const res = NextResponse.json({ error: quotaExceededMessage, requestId }, { status: 429 });
  res.headers.set("Retry-After", String(quota.retryAfterSeconds));
  return withCorsHeaders(res, request);
}

/** Validates uploaded file count cap and per-file magic bytes/MIME/size limits. */
export async function readAndValidateUploads(params: {
  uploadedFiles: File[];
  request: Request;
  route: string;
  requestId: string;
}): Promise<{ ok: true; items: ValidatedUploadItem[] } | { ok: false; response: NextResponse }> {
  const { uploadedFiles, request, route, requestId } = params;
  if (uploadedFiles.length > MAX_FILES_PER_REQUEST) {
    logger.warn(route, "too_many_files", requestId, { count: uploadedFiles.length });
    return {
      ok: false,
      response: withCorsHeaders(
        NextResponse.json(
          { error: `Maximum ${MAX_FILES_PER_REQUEST} files allowed per request.`, requestId },
          { status: 400 }
        ),
        request
      ),
    };
  }

  for (const file of uploadedFiles) {
    const preCheck = validateDeclaredUploadMetadata(file);
    if (preCheck) {
      logger.warn(route, "invalid_file_rejected", requestId, {
        fileName: sanitizeFilename(file.name),
        status: preCheck.status,
      });
      return {
        ok: false,
        response: withCorsHeaders(
          NextResponse.json({ error: preCheck.error, requestId }, { status: preCheck.status ?? 400 }),
          request
        ),
      };
    }
  }

  const buffered = await Promise.all(
    uploadedFiles.map(async (file) => ({ file, buffer: Buffer.from(await file.arrayBuffer()) }))
  );
  const items: ValidatedUploadItem[] = [];
  for (const { file, buffer } of buffered) {
    const safeName = sanitizeFilename(file.name);
    const check = validateUploadedFile(file, buffer);
    if (!check.ok || !check.detectedMime) {
      logger.warn(route, "invalid_file_rejected", requestId, { fileName: safeName, status: check.status });
      return {
        ok: false,
        response: withCorsHeaders(
          NextResponse.json({ error: check.error, requestId }, { status: check.status ?? 400 }),
          request
        ),
      };
    }
    items.push({ file, safeName, buffer, mimeType: check.detectedMime });
  }
  return { ok: true, items };
}
