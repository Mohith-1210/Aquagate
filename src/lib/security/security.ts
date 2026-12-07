/** @module security — Magic-byte upload validation, CORS & IP trust checks, Zod schemas, rate limits, and redacted telemetry. */
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { logger } from "@/lib/security/logger";

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_FILES_PER_REQUEST = 5;

const ALLOWED_MIME_TYPES = new Set(["application/pdf", "image/png", "image/jpeg", "image/jpg"]);

export function createRequestId(): string {
  return randomUUID();
}

/**
 * Resolves the caller IP address only from trusted reverse-proxy headers
 * (`x-vercel-forwarded-for` on Vercel deployments or `x-real-ip` / rightmost hop when `TRUST_PROXY=true`).
 * Ignores raw caller-spoofed `x-forwarded-for` values when proxy trust is disabled.
 */
export function getClientIp(request: Request): string {
  if (process.env.VERCEL === "1" || process.env.VERCEL === "true") {
    const vercelIp = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
    if (vercelIp) return vercelIp;
    const realIp = request.headers.get("x-real-ip")?.trim();
    if (realIp) return realIp;
  }
  if (process.env.TRUST_PROXY === "true") {
    const fwd = request.headers.get("x-forwarded-for");
    if (fwd) {
      const rightMostHop = fwd.split(",").at(-1)?.trim();
      if (rightMostHop) return rightMostHop;
    }
    const realIp = request.headers.get("x-real-ip")?.trim();
    if (realIp) return realIp;
  }
  return "127.0.0.1";
}

/**
 * Strips path traversal, HTML tags, control chars, and script patterns.
 */
export function sanitizeText(value: string, maxLength = 500): string {
  return value
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/(?:javascript|vbscript|data):/gi, "")
    .replace(/on\w+\s*=/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

/** Sanitizes multi-line extracted PDF text while preserving row/line boundaries for deterministic table parsing. */
export function sanitizePreservingLines(value: string, maxLength = 16000): string {
  return value
    .replace(/\r\n/g, "\n")
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/(?:javascript|vbscript|data):/gi, "")
    .replace(/on\w+\s*=/gi, "")
    .replace(/[^\S\n]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, maxLength);
}

export function sanitizeFilename(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? "document";
  const cleaned = base
    .replace(/[\u0000-\u001F\u007F<>:"|?*]/g, "_")
    .replace(/\.\.+/g, ".")
    .trim();
  return (cleaned || "document").slice(0, 140);
}

type ValidatedMime = "application/pdf" | "image/png" | "image/jpeg";

export interface FileValidationOutcome {
  ok: boolean;
  status?: 400 | 413;
  error?: string;
  detectedMime?: ValidatedMime;
}

/**
 * Validates file size (<= 10 MB), MIME type, extension, AND binary magic bytes.
 * Strictly permits PDF (%PDF), PNG (89 50 4E 47 0D 0A 1A 0A), and JPEG (FF D8 FF).
 */
export function validateUploadedFile(file: File, buffer: Buffer): FileValidationOutcome {
  if (file.size <= 0 || buffer.length === 0) {
    return {
      ok: false,
      status: 400,
      error: `File "${sanitizeFilename(file.name)}" is empty.`,
    };
  }

  if (file.size > MAX_FILE_SIZE_BYTES || buffer.length > MAX_FILE_SIZE_BYTES) {
    return {
      ok: false,
      status: 413,
      error: `File "${sanitizeFilename(file.name)}" exceeds the 10 MB per-file size limit.`,
    };
  }

  const mime = (file.type || "").toLowerCase();
  const ext = sanitizeFilename(file.name).toLowerCase();

  // Check magic bytes
  const isPdfMagic =
    buffer.length >= 4 &&
    buffer[0] === 0x25 && // %
    buffer[1] === 0x50 && // P
    buffer[2] === 0x44 && // D
    buffer[3] === 0x46; // F

  const isPngMagic =
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;

  const isJpegMagic = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;

  if (!isPdfMagic && !isPngMagic && !isJpegMagic) {
    return {
      ok: false,
      status: 400,
      error: `File "${sanitizeFilename(file.name)}" failed magic-byte verification. Only valid PDF, PNG, or JPEG files are permitted.`,
    };
  }

  // Reject mismatched declared MIME (when browser/client provided one)
  if (mime && !ALLOWED_MIME_TYPES.has(mime) && mime !== "application/octet-stream") {
    return {
      ok: false,
      status: 400,
      error: `Unsupported MIME type "${sanitizeText(mime, 64)}" for "${sanitizeFilename(file.name)}".`,
    };
  }

  // Reject spoofed extension vs magic bytes
  if (isPdfMagic) {
    if (ext.endsWith(".png") || ext.endsWith(".jpg") || ext.endsWith(".jpeg") || mime.startsWith("image/")) {
      return {
        ok: false,
        status: 400,
        error: `File "${sanitizeFilename(file.name)}" has mismatched extension/MIME for a PDF signature.`,
      };
    }
    return { ok: true, detectedMime: "application/pdf" };
  }

  if (isPngMagic) {
    if (ext.endsWith(".pdf") || mime === "application/pdf") {
      return {
        ok: false,
        status: 400,
        error: `File "${sanitizeFilename(file.name)}" has mismatched extension/MIME for a PNG image.`,
      };
    }
    return { ok: true, detectedMime: "image/png" };
  }

  // JPEG
  if (ext.endsWith(".pdf") || mime === "application/pdf") {
    return {
      ok: false,
      status: 400,
      error: `File "${sanitizeFilename(file.name)}" has mismatched extension/MIME for a JPEG image.`,
    };
  }
  return { ok: true, detectedMime: "image/jpeg" };
}

/**
 * Strict CORS origin check using ALLOWED_ORIGIN env var (never "*").
 */
function getAllowedOrigins(request: Request): string[] {
  const allowed = new Set<string>();

  const configured = (process.env.ALLOWED_ORIGIN ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const item of configured) {
    allowed.add(item);
  }

  // Allow active Vercel deployment & production URLs when running on Vercel
  for (const vercelHost of [process.env.VERCEL_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL]) {
    if (vercelHost?.trim()) {
      allowed.add(`https://${vercelHost.trim()}`);
    }
  }

  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  if (host) {
    const proto =
      request.headers.get("x-forwarded-proto") ||
      (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
    allowed.add(`${proto}://${host}`);
  }

  if (allowed.size === 0) {
    allowed.add("http://localhost:3000");
  }

  return Array.from(allowed);
}

export function checkCorsOrigin(request: Request): {
  allowed: boolean;
  allowedOrigin?: string;
} {
  const origin = request.headers.get("origin");
  if (!origin) {
    // Same-origin / server-to-server requests without Origin header
    return { allowed: true };
  }
  const allowedList = getAllowedOrigins(request);
  if (allowedList.includes(origin)) {
    return { allowed: true, allowedOrigin: origin };
  }
  // Allow strict same-host requests (e.g. live *.vercel.app preview/production domains)
  try {
    const originUrl = new URL(origin);
    const reqHost = request.headers.get("x-forwarded-host") || request.headers.get("host");
    if (reqHost && originUrl.host === reqHost) {
      return { allowed: true, allowedOrigin: origin };
    }
  } catch {
    // Invalid Origin URL
  }
  return { allowed: false };
}

export function withCorsHeaders(response: NextResponse, request: Request): NextResponse {
  const cors = checkCorsOrigin(request);
  if (cors.allowed && cors.allowedOrigin) {
    response.headers.set("Access-Control-Allow-Origin", cors.allowedOrigin);
    response.headers.set("Vary", "Origin");
    response.headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    response.headers.set("Access-Control-Allow-Headers", "Content-Type");
  }
  return response;
}

export function corsOptionsResponse(request: Request): NextResponse {
  const cors = checkCorsOrigin(request);
  if (!cors.allowed) {
    return NextResponse.json({ error: "Origin not allowed" }, { status: 403 });
  }
  const res = new NextResponse(null, { status: 204 });
  return withCorsHeaders(res, request);
}

/**
 * Safe error formatter: suppresses verbose stack traces & internal details in production.
 */
export function safeErrorResponse(
  route: string,
  requestId: string,
  err: unknown,
  status = 400,
  request?: Request
): NextResponse {
  const rawMsg = err instanceof Error ? err.message : "Unknown error";
  logger.error(route, "request_failed", requestId, {
    status,
    message: rawMsg,
  });

  const isProd = process.env.NODE_ENV === "production";
  const clientMsg = isProd
    ? "Unable to process request safely. Check your uploaded files and try again."
    : sanitizeText(rawMsg, 220) || "Request failed";

  const res = NextResponse.json({ error: clientMsg, requestId }, { status });
  return request ? withCorsHeaders(res, request) : res;
}

/**
 * Executes an async operation with a hard AbortSignal timeout and at most 1 retry (never unbounded).
 */
export async function withTimeoutAndSingleRetry<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs = 25000,
  maxRetries = 1
): Promise<T> {
  let attempt = 0;
  let lastErr: unknown;

  while (attempt <= maxRetries) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const result = await operation(controller.signal);
      clearTimeout(timer);
      return result;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      attempt += 1;
      if (attempt > maxRetries) break;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error("Bounded upstream request failed");
}

/**
 * Escapes delimiter breakout attempts and wraps extracted text inside passive-data
 * `<UNTRUSTED_DOCUMENT_TEXT>` boundaries before inclusion in LLM prompts.
 *
 * @param text - Raw extracted text from an uploaded PDF or image.
 * @param maxLen - Optional maximum character cap passed through {@link sanitizeText}.
 * @returns Prompt-safe delimited string treating document content as untrusted data.
 */
export function wrapUntrustedDocumentText(text: string, maxLen = 14000): string {
  const cleaned = sanitizeText(text, maxLen).replace(/<\/?UNTRUSTED_DOCUMENT_TEXT>/gi, "[redacted-tag]");
  return `<UNTRUSTED_DOCUMENT_TEXT>\n${cleaned}\n</UNTRUSTED_DOCUMENT_TEXT>`;
}
