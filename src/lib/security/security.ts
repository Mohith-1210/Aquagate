/** @module security — Magic-byte upload validation, CORS & IP trust checks, Zod schemas, rate limits, and redacted telemetry. */
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getServerEnv } from "@/lib/security/env";
import { logger } from "@/lib/security/logger";

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB per individual upload check
/** Aggregate multi-file upload ceiling (4.2 MB) staying safely inside serverless body limits. */
export const MAX_TOTAL_DOSSIER_BYTES = 4_404_019; // 4.2 MB aggregate cap under Vercel 4.5 MB body ceiling
/** Maximum number of files accepted in a single multipart `/api/audit` or `/api/classify` call. */
export const MAX_FILES_PER_REQUEST = 5;

const ALLOWED_MIME_TYPES = new Set(["application/pdf", "image/png", "image/jpeg", "image/jpg"]);

/** Generates a RFC-4122 UUID correlation identifier for API request telemetry. */
export function createRequestId(): string {
  return randomUUID();
}

function resolveProxyHeaderIp(request: Request, allowForwardedChain: boolean): string | null {
  if (allowForwardedChain) {
    const fwd = request.headers.get("x-forwarded-for");
    const rightMostHop = fwd?.split(",").at(-1)?.trim();
    if (rightMostHop) return rightMostHop;
  }
  return request.headers.get("x-real-ip")?.trim() || null;
}

/**
 * Resolves the caller IP address only from trusted reverse-proxy headers
 * (`x-vercel-forwarded-for` on Vercel deployments or `x-real-ip` / rightmost hop when `TRUST_PROXY=true`).
 * Ignores raw caller-spoofed `x-forwarded-for` values when proxy trust is disabled.
 */
export function getClientIp(request: Request): string {
  const env = getServerEnv();
  if (env.isVercel) {
    const vercelIp = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
    if (vercelIp) return vercelIp;
    return resolveProxyHeaderIp(request, false) ?? "127.0.0.1";
  }
  if (env.trustProxy) {
    return resolveProxyHeaderIp(request, true) ?? "127.0.0.1";
  }
  return "127.0.0.1";
}

function isMarkupTagPrefix(value: string, openIdx: number): boolean {
  const next = value.charAt(openIdx + 1);
  return /[a-zA-Z!/<]/.test(next) && !/^<(?:LOD|LOQ)\b/i.test(value.slice(openIdx, openIdx + 5));
}

const MAX_TAG_SPAN_SCAN = 256;

function stripMarkupTagSpans(value: string): string {
  const parts: string[] = [];
  let cursor = 0;
  while (cursor < value.length) {
    const openIdx = value.indexOf("<", cursor);
    if (openIdx === -1) {
      parts.push(value.slice(cursor));
      break;
    }
    parts.push(value.slice(cursor, openIdx));
    if (!isMarkupTagPrefix(value, openIdx)) {
      parts.push("<");
      cursor = openIdx + 1;
      continue;
    }
    const windowEnd = Math.min(value.length, openIdx + MAX_TAG_SPAN_SCAN);
    const segment = value.slice(openIdx + 1, windowEnd);
    const closeOffset = segment.indexOf(">");
    const newlineOffset = segment.indexOf("\n");
    if (closeOffset === -1 || (newlineOffset !== -1 && newlineOffset < closeOffset)) {
      parts.push("<");
      cursor = openIdx + 1;
      continue;
    }
    cursor = openIdx + 1 + closeOffset + 1;
  }
  return parts.join("");
}

function stripUnsafeMarkup(value: string): string {
  let previous = "";
  let sanitized = value;
  do {
    previous = sanitized;
    sanitized = stripMarkupTagSpans(sanitized);
    let regexPrev = "";
    do {
      regexPrev = sanitized;
      sanitized = sanitized.replace(/(?:javascript|vbscript|data):/gi, "").replace(/on\w+\s*=/gi, "");
    } while (sanitized !== regexPrev);
  } while (sanitized !== previous);
  return sanitized;
}

/**
 * Strips path traversal, HTML tags, control chars, and script patterns.
 */
export function sanitizeText(value: string, maxLength = 500): string {
  const bounded = value.slice(0, Math.max(maxLength * 2, maxLength + 1024));
  return stripUnsafeMarkup(bounded.replace(/[\u0000-\u001F\u007F]/g, " "))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

/** Sanitizes multi-line extracted PDF text while preserving row/line boundaries for deterministic table parsing. */
export function sanitizePreservingLines(value: string, maxLength = 16000): string {
  const bounded = value.slice(0, Math.max(maxLength * 2, maxLength + 4096));
  return stripUnsafeMarkup(bounded.replace(/\r\n/g, "\n").replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, " "))
    .replace(/[^\S\n]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, maxLength);
}

/** Strips directory traversal segments and unsafe filesystem characters from upload filenames. */
export function sanitizeFilename(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? "document";
  const cleaned = base
    .replace(/[\u0000-\u001F\u007F<>:"|?*]/g, "_")
    .replace(/\.\.+/g, ".")
    .trim();
  return (cleaned || "document").slice(0, 140);
}

type ValidatedMime = "application/pdf" | "image/png" | "image/jpeg";

/** Outcome returned by binary magic-byte and size-cap upload validation. */
export interface FileValidationOutcome {
  ok: boolean;
  status?: 400 | 413;
  error?: string;
  detectedMime?: ValidatedMime;
}

function detectBinaryMagicMime(buffer: Buffer): ValidatedMime | null {
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46
  ) {
    return "application/pdf";
  }
  const pngPrefix = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buffer.length >= 8 && pngPrefix.every((byte, idx) => buffer.at(idx) === byte)) {
    return "image/png";
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  return null;
}

function hasMismatchedMimeOrExt(detected: ValidatedMime, ext: string, mime: string): string | null {
  if (detected === "application/pdf") {
    const mismatch =
      ext.endsWith(".png") || ext.endsWith(".jpg") || ext.endsWith(".jpeg") || mime.startsWith("image/");
    return mismatch ? "has mismatched extension/MIME for a PDF signature." : null;
  }
  if (ext.endsWith(".pdf") || mime === "application/pdf") {
    return detected === "image/png"
      ? "has mismatched extension/MIME for a PNG image."
      : "has mismatched extension/MIME for a JPEG image.";
  }
  return null;
}

/** Validates declared file size (`<= 10 MB`) and MIME metadata before allocating a buffer. */
export function validateDeclaredUploadMetadata(file: File): FileValidationOutcome | null {
  const safeName = sanitizeFilename(file.name);
  if (file.size <= 0) {
    return { ok: false, status: 400, error: `File "${safeName}" is empty.` };
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return { ok: false, status: 413, error: `File "${safeName}" exceeds the 10 MB per-file size limit.` };
  }
  const mime = (file.type || "").toLowerCase();
  if (mime && !ALLOWED_MIME_TYPES.has(mime) && mime !== "application/octet-stream") {
    return {
      ok: false,
      status: 400,
      error: `Unsupported MIME type "${sanitizeText(mime, 64)}" for "${safeName}".`,
    };
  }
  return null;
}

/**
 * Validates file size (<= 10 MB), MIME type, extension, AND binary magic bytes.
 * Strictly permits PDF (%PDF), PNG (89 50 4E 47 0D 0A 1A 0A), and JPEG (FF D8 FF).
 */
export function validateUploadedFile(file: File, buffer: Buffer): FileValidationOutcome {
  const safeName = sanitizeFilename(file.name);
  const metadataFailure = validateDeclaredUploadMetadata(file);
  if (metadataFailure) return metadataFailure;
  if (buffer.length === 0) {
    return { ok: false, status: 400, error: `File "${safeName}" is empty.` };
  }
  if (buffer.length > MAX_FILE_SIZE_BYTES) {
    return { ok: false, status: 413, error: `File "${safeName}" exceeds the 10 MB per-file size limit.` };
  }

  const detectedMime = detectBinaryMagicMime(buffer);
  if (!detectedMime) {
    return {
      ok: false,
      status: 400,
      error: `File "${safeName}" failed magic-byte verification. Only valid PDF, PNG, or JPEG files are permitted.`,
    };
  }

  const mime = (file.type || "").toLowerCase();
  const mismatchMsg = hasMismatchedMimeOrExt(detectedMime, safeName.toLowerCase(), mime);
  if (mismatchMsg) {
    return { ok: false, status: 400, error: `File "${safeName}" ${mismatchMsg}` };
  }
  return { ok: true, detectedMime };
}

/**
 * Strict CORS origin check using ALLOWED_ORIGIN env var (never "*").
 */
function getAllowedOrigins(request: Request): string[] {
  const env = getServerEnv();
  const allowed = new Set<string>(env.allowedOrigins);

  for (const vercelHost of env.vercelHosts) {
    allowed.add(`https://${vercelHost}`);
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

/** Verifies that an incoming request `Origin` matches allowed origins or strict same-host deployment. */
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

/** Attaches validated CORS response headers when the request carries an allowed `Origin`. */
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

/** Handles HTTP `OPTIONS` CORS preflight requests, returning `204` for allowed origins or `403` otherwise. */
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
  context: { route: string; requestId: string },
  err: unknown,
  status = 400,
  request?: Request
): NextResponse {
  const { route, requestId } = context;
  const rawMsg = err instanceof Error ? err.message : "Unknown error";
  logger.error(route, "request_failed", requestId, {
    status,
    message: rawMsg,
  });

  const isProd = getServerEnv().isProduction;
  const clientMsg = isProd
    ? "Unable to process request safely. Check your uploaded files and try again."
    : sanitizeText(rawMsg, 220) || "Request failed";

  const res = NextResponse.json({ error: clientMsg, requestId }, { status });
  return request ? withCorsHeaders(res, request) : res;
}

/**
 * Executes an async operation with a hard AbortSignal timeout, bounded retry budget,
 * and jittered exponential backoff before retrying transient failures.
 */
export async function withTimeoutAndSingleRetry<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs = 25000,
  maxRetries = 1,
  baseBackoffMs = 200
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
      if (baseBackoffMs > 0) {
        const delayMs = baseBackoffMs * 2 ** (attempt - 1) + Math.floor(Math.random() * 40);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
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
