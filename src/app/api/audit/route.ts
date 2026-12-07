import { NextResponse } from "next/server";
import { evaluateCompliance } from "@/lib/compliance/compliance-engine";
import { getLiveFdaRefusals } from "@/lib/compliance/fda-client";
import { evaluateIntegrityAndVerdict } from "@/lib/compliance/integrity-engine";
import {
  MANDATORY_DOC_KEYS,
  classifyDocumentByContentAndName,
  extractReadableTextFromBuffer,
  isValidMandatoryDocKey,
} from "@/lib/extraction/document-parser";
import { extractStructuredDossier3Tier, type ExtractedDocBufferEntry } from "@/lib/extraction/pdf-extractor";
import { buildAuditRunResult, formatIstNow } from "@/lib/report/audit-trace-builder";
import { logger } from "@/lib/security/logger";
import { checkDailyGeminiQuota, checkRateLimit } from "@/lib/security/rate-limit";
import { SlotManifestSchema, SlotOrderSchema } from "@/lib/security/schemas";
import {
  MAX_FILES_PER_REQUEST,
  MAX_TOTAL_DOSSIER_BYTES,
  checkCorsOrigin,
  corsOptionsResponse,
  createRequestId,
  getClientIp,
  safeErrorResponse,
  sanitizeFilename,
  sanitizeText,
  validateUploadedFile,
  withCorsHeaders,
} from "@/lib/security/security";
import type { IncompleteDossierResponse, MandatoryDocKey } from "@/types/audit";

export const maxDuration = 30;

export function OPTIONS(request: Request) {
  return corsOptionsResponse(request);
}

function parseSlotHints(formData: FormData): { slotOrder: string[]; manifest: Map<string, string> } {
  let slotOrder: string[] = [];
  const rawSlotOrder = formData.get("slotOrder")?.toString();
  if (rawSlotOrder) {
    try {
      const check = SlotOrderSchema.safeParse(JSON.parse(rawSlotOrder));
      if (check.success) slotOrder = check.data;
    } catch {
      slotOrder = [];
    }
  }

  const manifest = new Map<string, string>();
  const rawManifest = formData.get("slotManifest")?.toString();
  if (rawManifest) {
    try {
      const check = SlotManifestSchema.safeParse(JSON.parse(rawManifest));
      if (check.success) {
        for (const [k, v] of Object.entries(check.data)) manifest.set(k, v);
      }
    } catch {
      manifest.clear();
    }
  }
  return { slotOrder, manifest };
}

async function resolveDocSlot(
  file: File,
  buffer: Buffer,
  mimeType: "application/pdf" | "image/png" | "image/jpeg",
  hintedByIndex: string | undefined,
  manifest: Map<string, string>
): Promise<MandatoryDocKey | undefined> {
  const safeName = sanitizeFilename(file.name);
  const directHint =
    isValidMandatoryDocKey(hintedByIndex) && hintedByIndex !== "unrecognized" ? hintedByIndex : undefined;
  const hinted = directHint ?? manifest.get(file.name) ?? manifest.get(safeName);
  if (isValidMandatoryDocKey(hinted) && hinted !== "unrecognized") return hinted;

  const previewText = sanitizeText(await extractReadableTextFromBuffer(buffer, mimeType), 12000);
  const fallbackClass = classifyDocumentByContentAndName(safeName, previewText);
  return fallbackClass.docType !== "unrecognized" ? fallbackClass.docType : undefined;
}

async function classifyAndValidateUploads(
  uploadedFiles: File[],
  slotOrder: string[],
  manifest: Map<string, string>,
  requestId: string
): Promise<
  | { ok: true; entries: ExtractedDocBufferEntry[]; presentSet: Set<MandatoryDocKey> }
  | { ok: false; response: NextResponse }
> {
  const uploadedBuffers = await Promise.all(
    uploadedFiles.map(async (file, idx) => ({ file, idx, buffer: Buffer.from(await file.arrayBuffer()) }))
  );

  const totalBytes = uploadedBuffers.reduce((acc, item) => acc + item.buffer.length, 0);
  if (totalBytes > MAX_TOTAL_DOSSIER_BYTES) {
    logger.warn("/api/audit", "dossier_payload_too_large", requestId, { totalBytes });
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: `Total dossier upload size (${(totalBytes / (1024 * 1024)).toFixed(1)} MB) exceeds the 4.2 MB aggregate request limit.`,
          requestId,
        },
        { status: 413 }
      ),
    };
  }

  const entries: ExtractedDocBufferEntry[] = [];
  const presentSet = new Set<MandatoryDocKey>();

  for (const { file, idx, buffer } of uploadedBuffers) {
    const check = validateUploadedFile(file, buffer);
    if (!check.ok || !check.detectedMime) {
      logger.warn("/api/audit", "invalid_file_rejected", requestId, {
        fileName: sanitizeFilename(file.name),
        status: check.status,
      });
      return {
        ok: false,
        response: NextResponse.json({ error: check.error, requestId }, { status: check.status ?? 400 }),
      };
    }
    const docType = await resolveDocSlot(file, buffer, check.detectedMime, slotOrder.at(idx), manifest);
    if (docType) {
      presentSet.add(docType);
      entries.push({ file, buffer, mimeType: check.detectedMime, docType });
    }
  }
  return { ok: true, entries, presentSet };
}

function buildIncompleteResponse(
  presentDocs: MandatoryDocKey[],
  missingDocs: MandatoryDocKey[]
): NextResponse {
  const incomplete: IncompleteDossierResponse = {
    incompleteDossier: true,
    message:
      "Incomplete Pre-Harvest Dossier — Uploaded record(s) alone are insufficient to verify export eligibility.",
    presentDocs,
    missingDocs,
  };
  return NextResponse.json(incomplete, { status: 422 });
}

function runPreAuditGuards(request: Request, requestId: string): NextResponse | null {
  if (process.env.NEXT_PUBLIC_MAINTENANCE_MODE === "true") {
    return withCorsHeaders(
      NextResponse.json(
        { error: "AquaGate is currently in scheduled maintenance.", requestId },
        { status: 503 }
      ),
      request
    );
  }
  const cors = checkCorsOrigin(request);
  if (!cors.allowed) {
    logger.warn("/api/audit", "cors_rejected", requestId);
    return NextResponse.json({ error: "Origin not allowed", requestId }, { status: 403 });
  }
  const rate = checkRateLimit(`audit:${getClientIp(request)}`, 20, 10 * 60 * 1000);
  if (!rate.allowed) {
    logger.warn("/api/audit", "rate_limited", requestId, { retryAfterSeconds: rate.retryAfterSeconds });
    const res = NextResponse.json(
      { error: "Rate limit exceeded. Please wait before submitting another audit.", requestId },
      { status: 429 }
    );
    res.headers.set("Retry-After", String(rate.retryAfterSeconds));
    return withCorsHeaders(res, request);
  }
  return null;
}

export async function POST(request: Request) {
  const requestId = createRequestId();
  const route = "/api/audit";
  const clientIp = getClientIp(request);
  const guardFailure = runPreAuditGuards(request, requestId);
  if (guardFailure) return guardFailure;

  try {
    const formData = await request.formData();
    const uploadedFiles = formData.getAll("files").filter((item): item is File => item instanceof File);
    if (uploadedFiles.length === 0)
      return withCorsHeaders(buildIncompleteResponse([], [...MANDATORY_DOC_KEYS]), request);

    if (uploadedFiles.length > MAX_FILES_PER_REQUEST) {
      logger.warn(route, "too_many_files", requestId, { count: uploadedFiles.length });
      return withCorsHeaders(
        NextResponse.json(
          { error: `Maximum ${MAX_FILES_PER_REQUEST} files allowed per request.`, requestId },
          { status: 400 }
        ),
        request
      );
    }

    const { slotOrder, manifest } = parseSlotHints(formData);
    const validated = await classifyAndValidateUploads(uploadedFiles, slotOrder, manifest, requestId);
    if (!validated.ok) return withCorsHeaders(validated.response, request);

    const presentDocs = MANDATORY_DOC_KEYS.filter((k) => validated.presentSet.has(k));
    const missingDocs = MANDATORY_DOC_KEYS.filter((k) => !validated.presentSet.has(k));
    if (missingDocs.length > 0) {
      logger.info(route, "incomplete_dossier_blocked", requestId, {
        presentCount: presentDocs.length,
        missingCount: missingDocs.length,
      });
      return withCorsHeaders(buildIncompleteResponse(presentDocs, missingDocs), request);
    }

    const ephtEntries = validated.entries.filter((e) => e.docType === "mpeda_epht");
    if (ephtEntries.length > 1) {
      const names = ephtEntries.map((d) => sanitizeFilename(d.file.name)).join(" and ");
      return withCorsHeaders(
        NextResponse.json(
          {
            error: `Multiple Doc 04 (MPEDA e-PHT Lab Report) files submitted (${names}). Upload a single authoritative e-PHT report per lot.`,
            requestId,
          },
          { status: 422 }
        ),
        request
      );
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim() ?? "";
    if (apiKey) {
      const quota = checkDailyGeminiQuota(clientIp);
      if (!quota.allowed) {
        logger.warn(route, "daily_ai_quota_exceeded", requestId, { limit: quota.limit });
        const res = NextResponse.json(
          { error: "Daily AI audit quota exceeded. Try again tomorrow.", requestId },
          { status: 429 }
        );
        res.headers.set("Retry-After", String(quota.retryAfterSeconds));
        return withCorsHeaders(res, request);
      }
    }

    const filesUsed = validated.entries.map((e) => sanitizeFilename(e.file.name));
    const extractionOutcome = await extractStructuredDossier3Tier(validated.entries, apiKey);
    if (!extractionOutcome.ok) {
      logger.warn(route, "zero_fabrication_extraction_failed", requestId, {
        reason: extractionOutcome.error,
      });
      return withCorsHeaders(
        NextResponse.json(
          { error: extractionOutcome.error, requestId },
          { status: extractionOutcome.status }
        ),
        request
      );
    }

    const { extracted, analytesMap } = extractionOutcome;
    const compliance = evaluateCompliance(extracted, analytesMap);
    const fdaStatus = { ...(await getLiveFdaRefusals(3)), checkedAt: formatIstNow() };
    const integrity = evaluateIntegrityAndVerdict(extracted, compliance);
    const result = buildAuditRunResult({
      extracted,
      analytesMap,
      classifiedEntries: validated.entries,
      filesUsed,
      compliance,
      integrity,
      fdaStatus,
    });

    logger.info(route, "audit_completed", requestId, {
      auditId: result.id,
      verdictLabel: result.verdictLabel,
      extractionSource: extracted.extractionSource,
    });
    return withCorsHeaders(NextResponse.json(result), request);
  } catch (err) {
    return safeErrorResponse(route, requestId, err, 400, request);
  }
}
