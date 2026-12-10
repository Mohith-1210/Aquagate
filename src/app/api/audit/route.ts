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
import {
  enforceDailyAiQuota,
  guardMutationRouteRequest,
  readAndValidateUploads,
  type ValidatedUploadItem,
} from "@/lib/security/api-guards";
import { getServerEnv } from "@/lib/security/env";
import { logger } from "@/lib/security/logger";
import { findDuplicateUploadedFileError, inspectPdfBinarySecurity } from "@/lib/security/pdf-guards";
import { SlotManifestSchema, SlotOrderSchema } from "@/lib/security/schemas";
import {
  MAX_TOTAL_DOSSIER_BYTES,
  corsOptionsResponse,
  createRequestId,
  safeErrorResponse,
  sanitizeFilename,
  sanitizeText,
  withCorsHeaders,
} from "@/lib/security/security";
import type { IncompleteDossierResponse, MandatoryDocKey } from "@/types/audit";

/** Next.js serverless execution timeout ceiling in seconds for 3-tier extraction. */
export const maxDuration = 30;

/** Handles CORS preflight requests for `/api/audit`. */
export function OPTIONS(request: Request) {
  return corsOptionsResponse(request);
}

function parseJsonWithSchema<T>(
  raw: FormDataEntryValue | null,
  parse: (v: unknown) => { success: boolean; data?: T }
): T | null {
  const str = raw?.toString();
  if (!str) return null;
  try {
    const check = parse(JSON.parse(str));
    return check.success && check.data !== undefined ? check.data : null;
  } catch {
    return null;
  }
}

function parseSlotHints(formData: FormData): { slotOrder: string[]; manifest: Map<string, string> } {
  const slotOrder = parseJsonWithSchema(formData.get("slotOrder"), (v) => SlotOrderSchema.safeParse(v)) ?? [];
  const manifestObj = parseJsonWithSchema(formData.get("slotManifest"), (v) =>
    SlotManifestSchema.safeParse(v)
  );
  const manifest = new Map<string, string>(manifestObj ? Object.entries(manifestObj) : []);
  return { slotOrder, manifest };
}

async function resolveDocSlot(
  item: ValidatedUploadItem,
  hintedByIndex: string | undefined,
  manifest: Map<string, string>
): Promise<MandatoryDocKey | undefined> {
  const directHint =
    isValidMandatoryDocKey(hintedByIndex) && hintedByIndex !== "unrecognized" ? hintedByIndex : undefined;
  const hinted = directHint ?? manifest.get(item.file.name) ?? manifest.get(item.safeName);
  if (isValidMandatoryDocKey(hinted) && hinted !== "unrecognized") return hinted;

  const previewText = sanitizeText(await extractReadableTextFromBuffer(item.buffer, item.mimeType), 12000);
  const fallbackClass = classifyDocumentByContentAndName(item.safeName, previewText);
  return fallbackClass.docType !== "unrecognized" ? fallbackClass.docType : undefined;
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

async function assignValidatedAuditSlots(
  items: ValidatedUploadItem[],
  formData: FormData,
  request: Request,
  requestId: string
): Promise<
  | { ok: true; entries: ExtractedDocBufferEntry[]; presentSet: Set<MandatoryDocKey> }
  | { ok: false; response: NextResponse }
> {
  const totalBytes = items.reduce((acc, item) => acc + item.buffer.length, 0);
  if (totalBytes > MAX_TOTAL_DOSSIER_BYTES) {
    logger.warn("/api/audit", "dossier_payload_too_large", requestId, { totalBytes });
    return {
      ok: false,
      response: withCorsHeaders(
        NextResponse.json(
          {
            error: `Total dossier upload size (${(totalBytes / (1024 * 1024)).toFixed(1)} MB) exceeds the 4.2 MB aggregate request limit.`,
            requestId,
          },
          { status: 413 }
        ),
        request
      ),
    };
  }

  for (const item of items) {
    const binCheck = inspectPdfBinarySecurity(item.safeName, item.buffer);
    if (!binCheck.ok) {
      logger.warn("/api/audit", "adversarial_pdf_rejected", requestId, { fileName: item.safeName });
      return {
        ok: false,
        response: withCorsHeaders(
          NextResponse.json({ error: binCheck.error, requestId }, { status: 422 }),
          request
        ),
      };
    }
  }

  const { slotOrder, manifest } = parseSlotHints(formData);
  const entries: ExtractedDocBufferEntry[] = [];
  const presentSet = new Set<MandatoryDocKey>();
  for (let idx = 0; idx < items.length; idx++) {
    const item = items.at(idx);
    if (!item) continue;
    const docType = await resolveDocSlot(item, slotOrder.at(idx), manifest);
    if (docType) {
      presentSet.add(docType);
      entries.push({ file: item.file, buffer: item.buffer, mimeType: item.mimeType, docType });
    }
  }
  return { ok: true, entries, presentSet };
}

function validateCompleteAuditDossier(
  entries: ExtractedDocBufferEntry[],
  presentSet: Set<MandatoryDocKey>,
  request: Request,
  requestId: string
): NextResponse | null {
  const route = "/api/audit";
  const dupError = findDuplicateUploadedFileError(entries);
  if (dupError) {
    logger.warn(route, "duplicate_file_hash_rejected", requestId);
    return withCorsHeaders(NextResponse.json({ error: dupError, requestId }, { status: 422 }), request);
  }

  const presentDocs = MANDATORY_DOC_KEYS.filter((k) => presentSet.has(k));
  const missingDocs = MANDATORY_DOC_KEYS.filter((k) => !presentSet.has(k));
  if (missingDocs.length > 0) {
    logger.info(route, "incomplete_dossier_blocked", requestId, {
      presentCount: presentDocs.length,
      missingCount: missingDocs.length,
    });
    return withCorsHeaders(buildIncompleteResponse(presentDocs, missingDocs), request);
  }

  const ephtEntries = entries.filter((e) => e.docType === "mpeda_epht");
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

  return null;
}

/** Validates a 5-document dossier bundle and executes the 4-agent compliance audit pipeline. */
export async function POST(request: Request) {
  const requestId = createRequestId();
  const route = "/api/audit";
  const guard = guardMutationRouteRequest({
    request,
    route,
    requestId,
    rateKeyPrefix: "audit",
    rateLimitMessage: "Rate limit exceeded. Please wait before submitting another audit.",
  });
  if (guard.failure) return guard.failure;

  try {
    const formData = await request.formData();
    const uploadedFiles = formData.getAll("files").filter((item): item is File => item instanceof File);
    if (uploadedFiles.length === 0)
      return withCorsHeaders(buildIncompleteResponse([], [...MANDATORY_DOC_KEYS]), request);

    const uploads = await readAndValidateUploads({ uploadedFiles, request, route, requestId });
    if (!uploads.ok) return uploads.response;

    const assigned = await assignValidatedAuditSlots(uploads.items, formData, request, requestId);
    if (!assigned.ok) return assigned.response;

    const dossierErr = validateCompleteAuditDossier(
      assigned.entries,
      assigned.presentSet,
      request,
      requestId
    );
    if (dossierErr) return dossierErr;

    const apiKey = getServerEnv().geminiApiKey;
    const quotaFailure = enforceDailyAiQuota({
      request,
      route,
      requestId,
      clientIp: guard.clientIp,
      apiKey,
      quotaExceededMessage: "Daily AI audit quota exceeded. Try again tomorrow.",
    });
    if (quotaFailure) return quotaFailure;

    const filesUsed = assigned.entries.map((e) => sanitizeFilename(e.file.name));
    const extractionOutcome = await extractStructuredDossier3Tier(assigned.entries, apiKey);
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

    const { extracted, analytesMap, provenance } = extractionOutcome;
    const compliance = evaluateCompliance(extracted, analytesMap);
    const fdaStatus = { ...(await getLiveFdaRefusals(3)), checkedAt: formatIstNow() };
    const integrity = evaluateIntegrityAndVerdict(extracted, compliance);
    const result = buildAuditRunResult({
      extracted,
      analytesMap,
      classifiedEntries: assigned.entries,
      filesUsed,
      compliance,
      integrity,
      fdaStatus,
      provenance,
      signingKey: getServerEnv().certSigningKey,
    });

    logger.info(route, "audit_completed", requestId, {
      auditId: result.id,
      verdictLabel: result.verdictLabel,
      extractionSource: extracted.extractionSource,
    });
    return withCorsHeaders(NextResponse.json(result), request);
  } catch (err) {
    return safeErrorResponse({ route, requestId }, err, 400, request);
  }
}
