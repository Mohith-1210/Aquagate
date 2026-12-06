import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import fdaFallback from "@/rules/fda_refusals_fallback.json";
import rules from "@/rules/market_mrl_rules.json";
import { evaluateCompliance } from "@/lib/compliance-engine";
import {
  MANDATORY_DOC_KEYS,
  classifyDocumentByContentAndName,
  extractReadableTextFromBuffer,
  isValidMandatoryDocKey,
} from "@/lib/document_parser";
import { evaluateIntegrityAndVerdict } from "@/lib/integrity-engine";
import { logger } from "@/lib/logger";
import {
  extractStructuredDossier3Tier,
  type ExtractedDocBufferEntry,
} from "@/lib/pdf-extractor";
import { checkDailyGeminiQuota, checkRateLimit } from "@/lib/rate_limit";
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
  withTimeoutAndSingleRetry,
} from "@/lib/security";
import type {
  AgentTraceStep,
  AuditRunResult,
  FdaRefusalEntry,
  FdaRefusalsContext,
  IncompleteDossierResponse,
  MandatoryDocKey,
} from "@/types/audit";

function formatIstNow(): string {
  const now = new Date();
  const istMs = now.getTime() + 5.5 * 60 * 60 * 1000;
  const d = new Date(istMs);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const day = String(d.getUTCDate()).padStart(2, "0");
  const mon = months[d.getUTCMonth()];
  const yr = d.getUTCFullYear();
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${day} ${mon} ${yr} · ${hh}:${mm} IST`;
}

async function fetchFdaRefusalStatus(): Promise<FdaRefusalsContext> {
  try {
    const res = await withTimeoutAndSingleRetry(
      (signal) =>
        fetch(`${rules.markets.USA.fdaApiUrl}?limit=3`, {
          signal,
          headers: { Accept: "application/json" },
        }),
      2500,
      1
    );
    if (res.ok) {
      let liveEntries: FdaRefusalEntry[] = [];
      try {
        const json = (await res.json()) as { result?: Array<Record<string, string>> };
        if (Array.isArray(json.result) && json.result.length > 0) {
          liveEntries = json.result.slice(0, 3).map((row) => ({
            importAlert: sanitizeText(row.ImportAlert || "16-124", 24),
            product: sanitizeText(row.ProductCodeDescription || "Aquacultured Shrimp & Prawns", 120),
            substance: sanitizeText(row.RefusalCharges || "Unapproved Animal Drug Residue", 120),
            origin: sanitizeText(row.CountryName || "India", 60),
            refusalDate: sanitizeText(row.RefusalDate || new Date().toISOString().slice(0, 10), 20),
            action: "Refused Entry · FDA Import Refusals API",
          }));
        }
      } catch {
        // Fallback structured list below if live schema differs
      }
      return {
        source: "live-fda-api",
        sourceLabel: "Live US FDA Data Dashboard API",
        checkedAt: formatIstNow(),
        activeAlerts: ["16-124", "16-127", "16-129"],
        recentRefusals: liveEntries.length > 0 ? liveEntries : fdaFallback.recentRefusals,
      };
    }
  } catch {
    // Graceful fallback when live FDA endpoint is unreachable or rate-limited
  }
  return {
    source: "local-fallback-cache",
    sourceLabel: `FDA Refusals Cache (${fdaFallback.cachedAt})`,
    checkedAt: formatIstNow(),
    activeAlerts: fdaFallback.activeAlerts.map((a) => a.importAlert),
    recentRefusals: fdaFallback.recentRefusals,
  };
}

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
    const uploadedFiles = formData
      .getAll("files")
      .filter((item): item is File => item instanceof File);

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

    // Parse positional slotOrder array + optional legacy name manifest
    let clientSlotOrder: string[] = [];
    const rawSlotOrder = formData.get("slotOrder")?.toString();
    if (rawSlotOrder) {
      try {
        const parsed = JSON.parse(rawSlotOrder) as unknown;
        if (Array.isArray(parsed)) {
          clientSlotOrder = parsed.map((v) => (typeof v === "string" ? v : ""));
        }
      } catch {
        clientSlotOrder = [];
      }
    }

    let clientManifest: Record<string, string> = {};
    const rawManifest = formData.get("slotManifest")?.toString();
    if (rawManifest) {
      try {
        clientManifest = JSON.parse(rawManifest) as Record<string, string>;
      } catch {
        clientManifest = {};
      }
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim() ?? "";

    // Validate uploads (<= 10MB, MIME, magic bytes) + resolve slot mapping
    const classifiedEntries: ExtractedDocBufferEntry[] = [];
    const presentSet = new Set<MandatoryDocKey>();

    for (let idx = 0; idx < uploadedFiles.length; idx++) {
      const file = uploadedFiles[idx];
      const buffer = Buffer.from(await file.arrayBuffer());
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

      const hintedByIndex = clientSlotOrder[idx];
      const hinted =
        (isValidMandatoryDocKey(hintedByIndex) && hintedByIndex !== "unrecognized"
          ? hintedByIndex
          : undefined) ??
        clientManifest[file.name] ??
        clientManifest[safeName];
      let docType =
        isValidMandatoryDocKey(hinted) && hinted !== "unrecognized" ? hinted : undefined;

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
    const fdaStatus = await fetchFdaRefusalStatus();

    // AGENT 3: CROSS-DOCUMENT INTEGRITY & SAFE HARVEST CALCULATOR
    const integrity = evaluateIntegrityAndVerdict(extracted, compliance);

    const otcReading = analytesMap.oxytetracycline ?? 0;
    const capReading = analytesMap.chloramphenicol ?? 0;
    const nitroReading = analytesMap.nitrofurans ?? 0;
    const mgReading = analytesMap.malachite_green ?? 0;

    // AGENT 4: REPORT & AUDIT TRAIL BUILDER + SHA-256 INTEGRITY SEAL
    const passCount = integrity.passingMarkets.length;
    const auditId = randomUUID();
    const nowIso = new Date().toISOString();

    const sealInput = JSON.stringify({
      id: auditId,
      lotId: extracted.lotId,
      farmId: extracted.farmId,
      verdictLabel: integrity.verdict,
      cap: capReading,
      nitro: nitroReading,
      mg: mgReading,
      otc: otcReading,
      ephtAgeDays: integrity.ephtAgeDays,
      markets: {
        USA: compliance.markets.USA.status,
        EU: compliance.markets.EU.status,
        Japan: compliance.markets.Japan.status,
        China: compliance.markets.China.status,
      },
    });
    const sha256Seal = createHash("sha256").update(sealInput).digest("hex");

    const steps: AgentTraceStep[] = [
      {
        id: "agent-1",
        agent: "Agent 1 — 3-Tier PDF Extractor (unpdf + Gemini + Regex)",
        detail: `Extracted ${filesUsed.length} records (${extracted.extractionSource}) · Lot ${extracted.lotId} · Farm ${extracted.farmId} · CAP ${capReading.toFixed(2)} µg/kg · OTC ${otcReading.toFixed(1)} µg/kg · e-PHT ${integrity.ephtAgeDays}d`,
        status: "completed",
        toolName: "extract_pond_lot_dossier_3tier",
        toolInput: {
          files: classifiedEntries.map((e) => ({ file: e.file.name, docType: e.docType })),
          extractionSource: extracted.extractionSource,
        },
        toolOutput: {
          lotId: extracted.lotId,
          farmId: extracted.farmId,
          pondNumber: extracted.pondNumber,
          species: extracted.species,
          ephtIssueDate: extracted.ephtIssueDate,
          harvestDate: extracted.harvestDate,
          ephtAgeDays: integrity.ephtAgeDays,
          inputsUsed: extracted.inputsUsed,
          analytesUgKg: {
            chloramphenicol: capReading,
            nitrofurans: nitroReading,
            malachite_green: mgReading,
            oxytetracycline: otcReading,
          },
          pageCitations: extracted.pageCitations,
        },
      },
      {
        id: "agent-2",
        agent: "Agent 2 — Deterministic 4-Market Compliance Engine",
        detail: `USA: ${compliance.markets.USA.status} | EU: ${compliance.markets.EU.status} | Japan: ${compliance.markets.Japan.status} | China: ${compliance.markets.China.status} (FDA Refusals: ${fdaStatus.source})`,
        status: compliance.caaBannedDetected || !compliance.ephtValid
          ? "failed"
          : integrity.failingMarkets.length > 0
            ? "warning"
            : "completed",
        toolName: "evaluate_compliance",
        toolInput: {
          rulebookVersion: rules.schemaVersion,
          ePhtAgeDays: integrity.ephtAgeDays,
        },
        toolOutput: {
          caaBannedDetected: compliance.caaBannedDetected,
          caaLegalCitation: compliance.caaLegalCitation,
          ephtValid: compliance.ephtValid,
          fdaImportAlertSource: fdaStatus.source,
          markets: Object.fromEntries(
            (["USA", "EU", "Japan", "China"] as const).map((code) => [
              code,
              {
                status: compliance.markets[code].status,
                failingRule: compliance.markets[code].failingRule,
                measured: compliance.markets[code].measuredDisplay,
                limit: compliance.markets[code].limitDisplay,
                legalCitation: compliance.markets[code].legalCitation,
              },
            ])
          ),
        },
      },
      {
        id: "agent-3",
        agent: "Agent 3 — Cross-Doc Integrity & Safe Harvest Calculator",
        detail: integrity.crossDocMismatch
          ? `Integrity mismatch detected (${integrity.integrityAlert.conflicts.length} conflict) -> ${integrity.verdict}`
          : integrity.safeHarvestDelayDays > 0
            ? `${integrity.verdict} (${integrity.safeHarvestDelayDays}d delay -> ${integrity.safeHarvestDate}) · ${passCount}/4 PASS`
            : `Cross-doc verified · e-PHT ${integrity.ephtAgeDays}d (${integrity.ephtExpired ? "EXPIRED" : "VALID"}) -> ${integrity.verdict}`,
        status:
          integrity.verdict === "EXPORT BLOCKED" || integrity.verdict === "HOLD — RE-CERTIFICATION REQUIRED"
            ? "failed"
            : integrity.verdict === "DELAY HARVEST"
              ? "warning"
              : "completed",
        toolName: "evaluate_integrity_and_verdict",
        toolInput: {
          documentClaimsCount: extracted.documentClaims.length,
          plannedHarvestDate: extracted.harvestDate,
          ephtIssueDate: extracted.ephtIssueDate,
        },
        toolOutput: {
          verdict: integrity.verdict,
          ephtAgeDays: integrity.ephtAgeDays,
          ephtExpired: integrity.ephtExpired,
          safeHarvestDelayDays: integrity.safeHarvestDelayDays,
          safeHarvestDate: integrity.safeHarvestDate,
          integrityAlert: integrity.integrityAlert,
        },
      },
      {
        id: "agent-4",
        agent: "Agent 4 — Certificate & SHA-256 Audit Seal Builder",
        detail: `Compiled Compliance Certificate (${integrity.verdict}) · SHA-256 Seal ${sha256Seal.slice(0, 12)}…`,
        status: "completed",
        toolName: "compile_compliance_certificate",
        toolInput: { lotId: extracted.lotId, verdict: integrity.verdict },
        toolOutput: {
          verdictLabel: integrity.verdict,
          verdictStatus: integrity.verdictStatus,
          sha256Seal,
          pdfReady: true,
        },
      },
    ];

    const result: AuditRunResult = {
      id: auditId,
      created_at: nowIso,
      updated_at: nowIso,
      created_by: "quality-manager",
      updated_by: "quality-manager",
      deleted_at: null,
      lotId: sanitizeText(extracted.lotId, 64),
      farmId: sanitizeText(extracted.farmId, 64),
      timestamp: formatIstNow(),
      countriesSummary: sanitizeText(integrity.countriesSummary, 160),
      verdictStatus: integrity.verdictStatus,
      verdictLabel: integrity.verdict,
      tone: integrity.tone,
      header: sanitizeText(integrity.header, 160),
      summary: sanitizeText(integrity.summary, 420),
      files: filesUsed,
      extracted,
      integrityAlert: integrity.integrityAlert,
      safeHarvestTimeline: integrity.safeHarvestTimeline,
      steps,
      markets:
        integrity.verdict === "HOLD — RE-CERTIFICATION REQUIRED"
          ? compliance.marketCards.map((c) =>
              c.status === "Pass"
                ? {
                    ...c,
                    status: "Fail",
                    tone: "crimson",
                    reason: `Residue screen passed (${c.measured}), HELD pending dossier verification (${integrity.countriesSummary})`,
                  }
                : c.status === "Delay"
                  ? {
                      ...c,
                      status: "Fail",
                      tone: "crimson",
                      reason: `${c.reason}; HELD pending dossier verification (${integrity.countriesSummary})`,
                    }
                  : c
            )
          : integrity.safeHarvestTimeline?.activeTreatmentWithdrawalHold
            ? compliance.marketCards.map((c) =>
                c.status === "Pass"
                  ? {
                      ...c,
                      status: "Delay",
                      tone: "ochre",
                      reason: `Residue screen passed (${c.measured}), HELD ${integrity.safeHarvestDelayDays}d pending active ${integrity.safeHarvestTimeline?.drugName ?? "antibiotic"} withdrawal completion`,
                    }
                  : c
              )
            : compliance.marketCards,
      preventedLossInrCr: integrity.preventedLossInrCr,
      sha256Seal,
      fdaContext: fdaStatus,
    };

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
