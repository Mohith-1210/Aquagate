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

/** Minimal structural runtime check guarding persisted localStorage AuditRunResult snapshots against corruption. */
export const StoredAuditRecordSchema = z
  .object({
    id: z.string(),
    lotId: z.string(),
    farmId: z.string(),
    timestamp: z.string(),
    countriesSummary: z.string(),
    verdictStatus: z.enum(["Export Ready", "Partially Eligible", "Blocked"]),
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
      inputsUsed: z.array(z.unknown()).optional(),
      inputsAndDates: z.array(z.string()),
      labAnalytesUgKg: z.array(z.unknown()),
      ephtIssueDate: z.string(),
      ePhtAgeDays: z.number(),
      samplingLeadDays: z.number(),
      harvestDate: z.string(),
      tonnageMt: z.number(),
      documentClaims: z.array(z.unknown()),
      pageCitations: z.array(z.string()),
      extractionSource: z.string(),
    }),
    steps: z.array(z.unknown()),
    markets: z.array(z.unknown()),
    preventedLossInrCr: z.number(),
    created_at: z.string().optional(),
    updated_at: z.string().optional(),
    created_by: z.string().optional(),
    updated_by: z.string().optional(),
    deleted_at: z.string().nullable().optional(),
  })
  .passthrough();
