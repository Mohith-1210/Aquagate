import { z } from "zod";

const ClassifiedDocEnum = z.enum([
  "caa_farm_id",
  "hatchery_cert",
  "input_log",
  "mpeda_epht",
  "harvest_slip",
  "unrecognized",
]);

/** Runtime Zod schema validating Gemini `/api/classify` JSON payloads. */
export const GeminiClassificationSchema = z.object({
  docType: ClassifiedDocEnum,
  confidence: z.enum(["high", "medium", "low"]).optional(),
  reason: z.string().max(400).optional(),
});

/** Runtime Zod schema validating `slotOrder` JSON array submitted in `/api/audit` FormData. */
export const SlotOrderSchema = z.array(z.string().max(64)).max(10);

/** Runtime Zod schema validating `slotManifest` filename-to-slot JSON object submitted in `/api/audit`. */
export const SlotManifestSchema = z.record(z.string().max(260), z.string().max(64));

const GeminiLabAnalyteItemSchema = z.object({
  key: z.string().max(80).optional(),
  name: z.string().max(120).optional(),
  measuredUgKg: z.number().finite().nullable().optional(),
  readingStatus: z.enum(["numeric", "nd", "unreadable"]).nullable().optional(),
  explicitlyPrinted: z.boolean().nullable().optional(),
  docId: z.string().max(40).nullable().optional(),
  sourceSlot: z.string().max(40).nullable().optional(),
  sourceFile: z.string().max(260).nullable().optional(),
  pageCitation: z.string().max(260).nullable().optional(),
});

const GeminiInputItemSchema = z.object({
  docId: z.string().max(40).nullable().optional(),
  name: z.string().max(200).optional(),
  applicationDate: z.string().max(80).nullable().optional(),
  dosage: z.string().max(120).nullable().optional(),
  withdrawalDays: z.number().finite().nullable().optional(),
  sourceFile: z.string().max(260).nullable().optional(),
  pageCitation: z.string().max(260).nullable().optional(),
});

const GeminiDocumentClaimSchema = z.object({
  docId: z.string().max(40).nullable().optional(),
  docType: z.string().max(40).optional(),
  fileName: z.string().max(260).nullable().optional(),
  farmId: z.string().max(120).nullable().optional(),
  pondNumber: z.string().max(60).nullable().optional(),
  lotId: z.string().max(120).nullable().optional(),
  species: z.string().max(120).nullable().optional(),
  documentDate: z.string().max(80).nullable().optional(),
});

/** Runtime Zod schema validating full Agent 1 Gemini extraction JSON output before deterministic reconciliation. */
export const GeminiParsedResponseSchema = z.object({
  lotId: z.string().max(120).nullable().optional(),
  farmId: z.string().max(120).nullable().optional(),
  pondNumber: z.string().max(60).nullable().optional(),
  species: z.string().max(120).nullable().optional(),
  gpsCoordinates: z.string().max(120).nullable().optional(),
  hatchery: z.string().max(160).nullable().optional(),
  stockingDate: z.string().max(80).nullable().optional(),
  ephtCertId: z.string().max(120).nullable().optional(),
  ephtSampleDate: z.string().max(80).nullable().optional(),
  ephtIssueDate: z.string().max(80).nullable().optional(),
  testingLab: z.string().max(180).nullable().optional(),
  harvestDate: z.string().max(80).nullable().optional(),
  harvestDateKind: z.enum(["planned", "actual", "unknown"]).nullable().optional(),
  tonnageMt: z.number().finite().nullable().optional(),
  tonnageVerifiedFromHarvestWeight: z.boolean().nullable().optional(),
  inputsUsed: z.array(GeminiInputItemSchema).max(50).nullable().optional(),
  labAnalytesUgKg: z.array(GeminiLabAnalyteItemSchema).max(50).nullable().optional(),
  documentClaims: z.array(GeminiDocumentClaimSchema).max(20).nullable().optional(),
  pageCitations: z.array(z.string().max(260)).max(30).nullable().optional(),
});

/** Runtime Zod schema validating isolated Doc 04 OCR response payloads. */
export const GeminiDoc04OcrSchema = GeminiParsedResponseSchema.pick({
  ephtCertId: true,
  ephtSampleDate: true,
  ephtIssueDate: true,
  testingLab: true,
  labAnalytesUgKg: true,
});

const MandatoryDocEnum = z.enum(["caa_farm_id", "hatchery_cert", "input_log", "mpeda_epht", "harvest_slip"]);

/** Runtime Zod schema validating US FDA OASIS dashboard envelope arrays safely. */
export const FdaApiEnvelopeSchema = z
  .object({
    result: z.array(z.record(z.string(), z.unknown())).optional(),
    Result: z.array(z.record(z.string(), z.unknown())).optional(),
  })
  .passthrough();

/** Runtime Zod schema validating `/api/classify` JSON payloads returned to the browser client. */
export const ClassifyApiResponseSchema = z.object({
  results: z
    .array(
      z.object({
        fileName: z.string(),
        docType: ClassifiedDocEnum,
        confidence: z.enum(["high", "medium", "low"]),
        reason: z.string(),
        method: z.enum(["gemini-2.5-flash", "content-keyword-fallback"]).default("content-keyword-fallback"),
        scores: z
          .object({
            caa_farm_id: z.number(),
            hatchery_cert: z.number(),
            input_log: z.number(),
            mpeda_epht: z.number(),
            harvest_slip: z.number(),
          })
          .optional(),
      })
    )
    .optional(),
  error: z.string().optional(),
});

const StoredAnalyteSchema = z.object({
  key: z.string(),
  name: z.string(),
  measuredUgKg: z.number(),
  explicitlyPrinted: z.boolean().optional(),
  sourceFile: z.string().optional(),
  pageCitation: z.string(),
});

const StoredInputUsageSchema = z.object({
  name: z.string(),
  applicationDate: z.string(),
  applicationDateVerified: z.boolean().optional(),
  relativeDaysBeforeHarvest: z.number().optional(),
  dosage: z.string().optional(),
  withdrawalDays: z.number().optional(),
  withdrawalDaysVerified: z.boolean().optional(),
  sourceFile: z.string(),
  pageCitation: z.string(),
});

const StoredDocumentClaimSchema = z.object({
  docType: MandatoryDocEnum,
  fileName: z.string(),
  farmId: z.string().optional(),
  farmIdFromText: z.boolean().optional(),
  pondNumber: z.string().optional(),
  pondFromText: z.boolean().optional(),
  lotId: z.string().optional(),
  lotFromText: z.boolean().optional(),
  species: z.string().optional(),
  speciesFromText: z.boolean().optional(),
  documentDate: z.string().optional(),
});

const StoredMarketCardSchema = z.object({
  name: z.string(),
  code: z.enum(["USA", "EU", "Japan", "China"]),
  status: z.enum(["Pass", "Delay", "Fail"]),
  tone: z.enum(["sage", "ochre", "crimson"]),
  measured: z.string(),
  limit: z.string(),
  reason: z.string(),
  failingRule: z.string().optional(),
  legalCitation: z.string().optional(),
  extractedValueUgKg: z.number().optional(),
  thresholdValueUgKg: z.number().optional(),
  thresholdBar: z
    .object({
      analyte: z.string(),
      measuredValue: z.number(),
      limitValue: z.number(),
      unit: z.string(),
      isZeroTolerance: z.boolean().optional(),
      unavailable: z.boolean().optional(),
    })
    .optional(),
});

const StoredAgentStepSchema = z.object({
  id: z.string(),
  agent: z.string(),
  detail: z.string(),
  status: z.enum(["completed", "warning", "failed"]),
  toolName: z.string(),
  toolInput: z.record(z.string(), z.unknown()),
  toolOutput: z.record(z.string(), z.unknown()),
});

/** Runtime Zod schema validating server-emitted and stored field provenance rows. */
export const FieldProvenanceSchema = z.object({
  fieldKey: z.string().max(120),
  label: z.string().max(260),
  docSlot: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
  docName: z.string().max(260),
  value: z.string().max(420),
  rawSnippet: z.string().max(160),
  page: z.number().int().min(1).nullable(),
  source: z.enum(["text-layer", "gemini-json", "ocr"]),
  agreement: z.enum(["VERIFIED", "SINGLE_SOURCE", "CONFLICT", "OCR_ONLY"]),
  decidesVerdict: z.boolean(),
});

/** Runtime Zod schema validating recorded QA visual confirmations persisted in browser history. */
const QaVisualConfirmationSchema = z.object({
  fieldKey: z.string().max(120),
  value: z.string().max(320),
  docSlot: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
  page: z.number().int().min(1).nullable(),
  confirmedAt: z.string().max(64),
});

/** Structural runtime Zod schema guarding persisted localStorage `AuditRunResult` snapshots. */
export const StoredAuditRecordSchema = z
  .object({
    id: z.string(),
    lotId: z.string(),
    farmId: z.string(),
    timestamp: z.string(),
    countriesSummary: z.string(),
    verdictStatus: z.enum(["Export Ready", "Partially Eligible", "Blocked"]),
    verdictLabel: z
      .enum(["CLEARED FOR EXPORT", "EXPORT BLOCKED", "DELAY HARVEST", "HOLD — RE-CERTIFICATION REQUIRED"])
      .optional(),
    tone: z.enum(["sage", "ochre", "crimson"]),
    header: z.string(),
    summary: z.string(),
    files: z.array(z.string()),
    extracted: z.object({
      lotId: z.string(),
      farmId: z.string(),
      pondNumber: z.string(),
      species: z.string(),
      gpsCoordinates: z.string(),
      hatchery: z.string(),
      stockingDate: z.string(),
      inputsUsed: z.array(StoredInputUsageSchema).default([]),
      inputsAndDates: z.array(z.string()),
      labAnalytesUgKg: z.array(StoredAnalyteSchema),
      ephtIssueDate: z.string(),
      ePhtAgeDays: z.number(),
      samplingLeadDays: z.number(),
      harvestDate: z.string(),
      tonnageMt: z.number(),
      documentClaims: z.array(StoredDocumentClaimSchema),
      pageCitations: z.array(z.string()),
      securityWarnings: z.array(z.string()).optional(),
      extractionSource: z.enum([
        "gemini-2.5-flash",
        "gemini-2.5-flash+deterministic",
        "gemini-2.5-flash-ocr",
        "deterministic-parser",
      ]),
    }),
    integrityAlert: z
      .object({
        detected: z.boolean(),
        summary: z.string(),
        conflicts: z.array(
          z.object({
            field: z.string(),
            details: z.string(),
            conflictingFiles: z.array(z.string()),
          })
        ),
      })
      .optional(),
    safeHarvestTimeline: z
      .object({
        required: z.boolean(),
        activeTreatmentWithdrawalHold: z.boolean().optional(),
        drugName: z.string(),
        withdrawalDays: z.number(),
        drugAppliedDate: z.string(),
        dosage: z.string().optional(),
        drugAppliedDateVerified: z.boolean().optional(),
        withdrawalDaysVerified: z.boolean().optional(),
        withdrawalCompleteDate: z.string(),
        earliestEphtBookingDate: z.string(),
        earliestSafeHarvestDate: z.string(),
        plannedHarvestDate: z.string(),
        daysShort: z.number(),
      })
      .optional(),
    steps: z.array(StoredAgentStepSchema),
    markets: z.array(StoredMarketCardSchema),
    preventedLossInrCr: z.number(),
    sha256Seal: z.string().optional(),
    fdaContext: z
      .object({
        source: z.enum(["live-fda-api", "local-fallback-cache"]),
        sourceLabel: z.string(),
        checkedAt: z.string(),
        activeAlerts: z.array(z.string()),
        recentRefusals: z.array(
          z.object({
            importAlert: z.string(),
            product: z.string(),
            substance: z.string(),
            origin: z.string(),
            refusalDate: z.string(),
            action: z.string(),
          })
        ),
      })
      .optional(),
    created_at: z.string().optional(),
    updated_at: z.string().optional(),
    created_by: z.string().optional(),
    updated_by: z.string().optional(),
    deleted_at: z.string().nullable().optional(),
    provenance: z.array(FieldProvenanceSchema).default([]),
    visualConfirmations: z.array(QaVisualConfirmationSchema).default([]),
    documentSha256: z.array(z.string()).optional(),
    certificate: z
      .object({
        code: z.string(),
        signed: z.boolean(),
      })
      .optional(),
  })
  .passthrough();

/** Request payload accepted by `POST /api/verify`. */
export const VerifyCertificateRequestSchema = z.object({
  code: z.string().trim().min(1).max(12000),
});

/** Runtime Zod schema validating incomplete `<5` dossier refusal envelopes returned by `/api/audit`. */
export const IncompleteDossierResponseSchema = z
  .object({
    incompleteDossier: z.literal(true),
    message: z.string().default("Incomplete pre-harvest dossier."),
    presentDocs: z.array(MandatoryDocEnum).default([]),
    missingDocs: z.array(MandatoryDocEnum).default([]),
  })
  .passthrough();
