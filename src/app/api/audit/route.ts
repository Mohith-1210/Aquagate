import { NextResponse } from "next/server";
import { buildAuditRunResult, formatIstNow } from "@/lib/report/audit-trace-builder";
import { getLiveFdaRefusals } from "@/lib/compliance/fda-client";
import { evaluateCompliance } from "@/lib/compliance/compliance-engine";
import {
  MANDATORY_DOC_KEYS,
  classifyDocumentByContentAndName,
  extractReadableTextFromBuffer,
  isValidMandatoryDocKey,
} from "@/lib/extraction/document-parser";
import { evaluateIntegrityAndVerdict } from "@/lib/compliance/integrity-engine";
import { logger } from "@/lib/security/logger";
import { extractStructuredDossier3Tier, type ExtractedDocBufferEntry } from "@/lib/extraction/pdf-extractor";
import { checkDailyGeminiQuota, checkRateLimit } from "@/lib/security/rate-limit";
import { SlotManifestSchema, SlotOrderSchema } from "@/lib/security/schemas";
import {
  MAX_FILES_PER_REQUEST,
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

export function OPTIONS(request: Request) {
  return corsOptionsResponse(request);
}

export async function POST(request: Request) {
  const requestId = createRequestId();
  const route = "/api/audit";
  const clientIp = getClientIp(request);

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
    logger.warn(route, "cors_rejected", requestId);
    return NextResponse.json({ error: "Origin not allowed", requestId }, { status: 403 });
  }

  const rate = checkRateLimit(`audit:${clientIp}`, 20, 10 * 60 * 1000);
  if (!rate.allowed) {
    logger.warn(route, "rate_limited", requestId, { retryAfterSeconds: rate.retryAfterSeconds });
    const res = NextResponse.json(
      { error: "Rate limit exceeded. Please wait before submitting another audit.", requestId },
      { status: 429 }
    );
    res.headers.set("Retry-After", String(rate.retryAfterSeconds));
    return withCorsHeaders(res, request);
  }

  try {
    const formData = await request.formData();
    const uploadedFiles = formData.getAll("files").filter((item): item is File => item instanceof File);

    if (uploadedFiles.length === 0) {
      const incomplete: IncompleteDossierResponse = {
        incompleteDossier: true,
        message:
          "Incomplete Pre-Harvest Dossier — Uploaded record(s) alone are insufficient to verify export eligibility.",
        presentDocs: [],
        missingDocs: [...MANDATORY_DOC_KEYS],
      };
      return withCorsHeaders(NextResponse.json(incomplete, { status: 422 }), request);
    }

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

    // Parse & Zod-validate positional slotOrder array + filename manifest
    let clientSlotOrder: string[] = [];
    const rawSlotOrder = formData.get("slotOrder")?.toString();
    if (rawSlotOrder) {
      try {
        const orderCheck = SlotOrderSchema.safeParse(JSON.parse(rawSlotOrder));
        if (orderCheck.success) {
          clientSlotOrder = orderCheck.data;
        }
      } catch {
        clientSlotOrder = [];
      }
    }

    const clientManifest = new Map<string, string>();
    const rawManifest = formData.get("slotManifest")?.toString();
    if (rawManifest) {
      try {
        const manifestCheck = SlotManifestSchema.safeParse(JSON.parse(rawManifest));
        if (manifestCheck.success) {
          for (const [k, v] of Object.entries(manifestCheck.data)) {
            clientManifest.set(k, v);
          }
        }
      } catch {
        clientManifest.clear();
      }
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim() ?? "";

    // Validate uploads concurrently (<= 10MB, MIME, magic bytes) + resolve slot mapping
    const classifiedEntries: ExtractedDocBufferEntry[] = [];
    const presentSet = new Set<MandatoryDocKey>();
    const uploadedBuffers = await Promise.all(
      uploadedFiles.map(async (file, idx) => ({
        file,
        idx,
        buffer: Buffer.from(await file.arrayBuffer()),
      }))
    );

    for (const { file, idx, buffer } of uploadedBuffers) {
      const check = validateUploadedFile(file, buffer);
      if (!check.ok || !check.detectedMime) {
        logger.warn(route, "invalid_file_rejected", requestId, {
          fileName: sanitizeFilename(file.name),
          status: check.status,
        });
        return withCorsHeaders(
          NextResponse.json({ error: check.error, requestId }, { status: check.status ?? 400 }),
          request
        );
      }

      const safeName = sanitizeFilename(file.name);
      const mimeType = check.detectedMime;

      const hintedByIndex = clientSlotOrder.at(idx);
      const hinted =
        (isValidMandatoryDocKey(hintedByIndex) && hintedByIndex !== "unrecognized"
          ? hintedByIndex
          : undefined) ??
        clientManifest.get(file.name) ??
        clientManifest.get(safeName);
      let docType = isValidMandatoryDocKey(hinted) && hinted !== "unrecognized" ? hinted : undefined;

      if (!docType) {
        const previewText = sanitizeText(await extractReadableTextFromBuffer(buffer, mimeType), 12000);
        const fallbackClass = classifyDocumentByContentAndName(safeName, previewText);
        if (fallbackClass.docType !== "unrecognized") {
          docType = fallbackClass.docType;
        }
      }

      if (docType) {
        presentSet.add(docType);
        classifiedEntries.push({
          file,
          buffer,
          mimeType,
          docType,
        });
      }
    }

    const presentDocs = MANDATORY_DOC_KEYS.filter((k) => presentSet.has(k));
    const missingDocs = MANDATORY_DOC_KEYS.filter((k) => !presentSet.has(k));

    if (missingDocs.length > 0) {
      logger.info(route, "incomplete_dossier_blocked", requestId, {
        presentCount: presentDocs.length,
        missingCount: missingDocs.length,
      });
      const incomplete: IncompleteDossierResponse = {
        incompleteDossier: true,
        message:
          "Incomplete Pre-Harvest Dossier — Uploaded record(s) alone are insufficient to verify export eligibility.",
        presentDocs,
        missingDocs,
      };
      return withCorsHeaders(NextResponse.json(incomplete, { status: 422 }), request);
    }

    const ephtEntries = classifiedEntries.filter((e) => e.docType === "mpeda_epht");
    if (ephtEntries.length > 1) {
      return withCorsHeaders(
        NextResponse.json(
          {
            error: `Multiple Doc 04 (MPEDA e-PHT Lab Report) files submitted (${ephtEntries
              .map((d) => sanitizeFilename(d.file.name))
              .join(" and ")}). Upload a single authoritative e-PHT report per lot.`,
            requestId,
          },
          { status: 422 }
        ),
        request
      );
    }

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

    const filesUsed = classifiedEntries.map((e) => sanitizeFilename(e.file.name));

    // AGENT 1: 3-TIER EXTRACTION PIPELINE (unpdf -> Gemini 2.5 Flash + deterministic -> OCR; ZERO-FABRICATION)
    const extractionOutcome = await extractStructuredDossier3Tier(classifiedEntries, apiKey);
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

    // AGENT 2: PURE DETERMINISTIC 4-MARKET COMPLIANCE ENGINE (ZERO AI MATH)
    const compliance = evaluateCompliance(extracted, analytesMap);
    const fdaStatus = {
      ...(await getLiveFdaRefusals(3)),
      checkedAt: formatIstNow(),
    };

    // AGENT 3: CROSS-DOCUMENT INTEGRITY & SAFE HARVEST CALCULATOR
    const integrity = evaluateIntegrityAndVerdict(extracted, compliance);

    // AGENT 4: REPORT & AUDIT TRAIL BUILDER + SHA-256 INTEGRITY SEAL
    const result = buildAuditRunResult({
      extracted,
      analytesMap,
      classifiedEntries,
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
