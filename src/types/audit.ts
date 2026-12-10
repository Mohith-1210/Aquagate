/** Mandatory pre-harvest document slot identifiers required for a complete dossier. */
export type MandatoryDocKey = "caa_farm_id" | "hatchery_cert" | "input_log" | "mpeda_epht" | "harvest_slip";

/** Possible slot assignment outcomes including unrecognized uploads. */
export type ClassifiedDocType = MandatoryDocKey | "unrecognized";

/** Result returned by `POST /api/classify` for a single uploaded dossier file. */
export interface ClassifyFileResult {
  fileName: string;
  docType: ClassifiedDocType;
  confidence: "high" | "medium" | "low";
  reason: string;
  method: "gemini-2.5-flash" | "content-keyword-fallback";
  scores?: Record<MandatoryDocKey, number>;
}

/** High-level export readiness status stored in audit ledgers and CSV exports. */
export type AuditVerdictStatus = "Export Ready" | "Partially Eligible" | "Blocked";
/** Canonical compliance verdict label displayed across UI banners and PDF certificates. */
export type CanonicalVerdictLabel =
  "CLEARED FOR EXPORT" | "EXPORT BLOCKED" | "DELAY HARVEST" | "HOLD — RE-CERTIFICATION REQUIRED";
/** Visual semantic color tone mapped to verdict severity. */
export type VerdictTone = "sage" | "ochre" | "crimson";

/** Parsed farm medicine, feed, or veterinary input entry from Doc 03. */
export interface ExtractedInputUsage {
  name: string;
  applicationDate: string;
  applicationDateVerified?: boolean;
  relativeDaysBeforeHarvest?: number;
  dosage?: string;
  withdrawalDays?: number;
  withdrawalDaysVerified?: boolean;
  sourceFile: string;
  pageCitation: string;
}

/** Quantitative or ND laboratory analyte measurement parsed from Doc 04. */
export interface ExtractedAnalyte {
  key: string;
  name: string;
  measuredUgKg: number;
  explicitlyPrinted?: boolean;
  sourceFile?: string;
  pageCitation: string;
}

/** Per-document identity claims extracted independently for cross-file consistency verification. */
export interface DocumentClaimRecord {
  docType: MandatoryDocKey;
  fileName: string;
  farmId?: string;
  farmIdFromText?: boolean;
  pondNumber?: string;
  pondFromText?: boolean;
  lotId?: string;
  lotFromText?: boolean;
  species?: string;
  speciesFromText?: boolean;
  documentDate?: string;
}

/** Normalized lot-level dossier metadata and measurements extracted across all 5 files. */
export interface ExtractedLotData {
  lotId: string;
  farmId: string;
  pondNumber: string;
  species: string;
  gpsCoordinates: string;
  hatchery: string;
  stockingDate: string;
  inputsUsed: ExtractedInputUsage[];
  inputsAndDates: string[];
  labAnalytesUgKg: ExtractedAnalyte[];
  ephtCertId?: string;
  ephtSampleDate?: string;
  ephtIssueDate: string;
  ephtIssueDateVerified?: boolean;
  testingLab?: string;
  ePhtAgeDays: number;
  samplingLeadDays: number;
  harvestDate: string;
  harvestDateVerified?: boolean;
  tonnageMt: number;
  tonnageVerified?: boolean;
  labDataExtracted?: boolean;
  documentClaims: DocumentClaimRecord[];
  pageCitations: string[];
  extractionDisagreements?: string[];
  extractionFallbackNote?: string;
  securityWarnings?: string[];
  extractionSource:
    "gemini-2.5-flash" | "gemini-2.5-flash+deterministic" | "gemini-2.5-flash-ocr" | "deterministic-parser";
}

/** Cross-document mismatch describing a specific conflicting identifier or date across two files. */
export interface IntegrityConflict {
  field: string;
  details: string;
  conflictingFiles: string[];
}

/** Summary of all cross-document Farm, Pond, Lot, Species, or timeline conflicts in a dossier. */
export interface IntegrityMismatchAlert {
  detected: boolean;
  summary: string;
  conflicts: IntegrityConflict[];
}

/** Deterministic Safe Harvest booking and withdrawal calendar computed by Agent 3. */
export interface SafeHarvestTimeline {
  required: boolean;
  activeTreatmentWithdrawalHold?: boolean;
  drugName: string;
  withdrawalDays: number;
  drugAppliedDate: string;
  dosage?: string;
  drugAppliedDateVerified?: boolean;
  withdrawalDaysVerified?: boolean;
  withdrawalCompleteDate: string;
  earliestEphtBookingDate: string;
  earliestSafeHarvestDate: string;
  plannedHarvestDate: string;
  daysShort: number;
}

/** Structured execution step recorded by Agents 1–4 for the transparent audit trail drawer. */
export interface AgentTraceStep {
  id: string;
  agent: string;
  detail: string;
  status: "completed" | "warning" | "failed";
  toolName: string;
  toolInput: Record<string, unknown>;
  toolOutput: Record<string, unknown>;
}

/** Quantitative limit comparison payload driving UI visual MRL bar gauges. */
export interface MarketThresholdBarData {
  analyte: string;
  measuredValue: number;
  limitValue: number;
  unit: string;
  isZeroTolerance?: boolean;
  unavailable?: boolean;
}

/** Per-market residue threshold comparison result rendered in verdict cards and PDFs. */
export interface MarketVerdictCard {
  name: string;
  code: "USA" | "EU" | "Japan" | "China";
  status: "Pass" | "Delay" | "Fail";
  tone: VerdictTone;
  measured: string;
  limit: string;
  reason: string;
  failingRule?: string;
  legalCitation?: string;
  extractedValueUgKg?: number;
  thresholdValueUgKg?: number;
  thresholdBar?: MarketThresholdBarData;
}

/** Normalized US FDA Seafood Import Refusal record surfaced alongside market verdicts. */
export interface FdaRefusalEntry {
  importAlert: string;
  product: string;
  substance: string;
  origin: string;
  refusalDate: string;
  action: string;
}

/** Live or cached US FDA border enforcement summary attached to completed audits. */
export interface FdaRefusalsContext {
  source: "live-fda-api" | "local-fallback-cache";
  sourceLabel: string;
  checkedAt: string;
  activeAlerts: string[];
  recentRefusals: FdaRefusalEntry[];
}

/** Origin tier used to extract a deciding field from the uploaded dossier. */
export type ProvenanceSource = "text-layer" | "gemini-json" | "ocr";

/** Deterministic cross-extractor agreement classification derived on the server. */
export type ProvenanceAgreement = "VERIFIED" | "SINGLE_SOURCE" | "CONFLICT" | "OCR_ONLY";

/** Source provenance & confirmation requirement metadata for a deciding audit field. */
export interface FieldProvenance {
  fieldKey: string;
  label: string;
  docSlot: 1 | 2 | 3 | 4 | 5;
  docName: string;
  value: string;
  rawSnippet: string;
  page: number | null;
  source: ProvenanceSource;
  agreement: ProvenanceAgreement;
  decidesVerdict: boolean;
}

/** Recorded Quality Manager visual confirmation for a flagged provenance item. */
export interface QaVisualConfirmation {
  fieldKey: string;
  value: string;
  docSlot: 1 | 2 | 3 | 4 | 5;
  page: number | null;
  confirmedAt: string;
}

/** Full persisted pre-harvest audit verdict payload including 4-agent traces and market routing. */
export interface AuditRunResult {
  id: string;
  created_at: string;
  updated_at: string;
  created_by: string;
  updated_by: string;
  deleted_at: string | null;
  lotId: string;
  farmId: string;
  timestamp: string;
  countriesSummary: string;
  verdictStatus: AuditVerdictStatus;
  verdictLabel?: CanonicalVerdictLabel;
  tone: VerdictTone;
  header: string;
  summary: string;
  files: string[];
  extracted: ExtractedLotData;
  integrityAlert?: IntegrityMismatchAlert;
  safeHarvestTimeline?: SafeHarvestTimeline;
  steps: AgentTraceStep[];
  markets: MarketVerdictCard[];
  preventedLossInrCr: number;
  sha256Seal?: string;
  fdaContext?: FdaRefusalsContext;
  provenance?: FieldProvenance[];
  visualConfirmations?: QaVisualConfirmation[];
  documentSha256?: string[];
  certificate?: {
    code: string;
    signed: boolean;
  };
}

/** Public verification summary returned strictly when a certificate signature checks out (`VALID`). */
export interface CertificateVerificationSummary {
  lotId: string;
  verdict: string;
  issuedAt: string;
  documentSha256: string[];
}

/** Verification statuses emitted by `POST /api/verify`. */
export type CertificateVerificationStatus = "VALID" | "TAMPERED" | "UNSIGNED_SERVER" | "MALFORMED";

/** Response payload returned by `POST /api/verify`. */
export interface CertificateVerificationResponse {
  status: CertificateVerificationStatus;
  summary?: CertificateVerificationSummary;
}

/** HTTP 422 payload returned when fewer than all 5 mandatory documents are present. */
export interface IncompleteDossierResponse {
  incompleteDossier: true;
  message: string;
  presentDocs: MandatoryDocKey[];
  missingDocs: MandatoryDocKey[];
}
