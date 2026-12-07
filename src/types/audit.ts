/** Mandatory pre-harvest document slot identifiers required for a complete dossier. */
export type MandatoryDocKey =
  | "caa_farm_id"
  | "hatchery_cert"
  | "input_log"
  | "mpeda_epht"
  | "harvest_slip";

/** Canonical semantic alias for {@link MandatoryDocKey}. */
export type DocumentSlot = MandatoryDocKey;

/** Possible slot assignment outcomes including unrecognized uploads. */
export type ClassifiedDocType = MandatoryDocKey | "unrecognized";

export interface ClassifyFileResult {
  fileName: string;
  docType: ClassifiedDocType;
  confidence: "high" | "medium" | "low";
  reason: string;
  method: "gemini-2.5-flash" | "content-keyword-fallback";
  scores?: Record<MandatoryDocKey, number>;
}

export type AuditVerdictStatus = "Export Ready" | "Partially Eligible" | "Blocked";
export type CanonicalVerdictLabel =
  | "CLEARED FOR EXPORT"
  | "EXPORT BLOCKED"
  | "DELAY HARVEST"
  | "HOLD — RE-CERTIFICATION REQUIRED";
export type VerdictTone = "sage" | "ochre" | "crimson";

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

/** Semantic alias for {@link ExtractedAnalyte}. */
export type ResidueFinding = ExtractedAnalyte;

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
  extractionSource:
    | "gemini-2.5-flash"
    | "gemini-2.5-flash+deterministic"
    | "gemini-2.5-flash-ocr"
    | "deterministic-parser";
}

/** Semantic alias for {@link ExtractedLotData}. */
export type ExtractedDossier = ExtractedLotData;

export interface IntegrityConflict {
  field: string;
  details: string;
  conflictingFiles: string[];
}

export interface IntegrityMismatchAlert {
  detected: boolean;
  summary: string;
  conflicts: IntegrityConflict[];
}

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

export interface AgentTraceStep {
  id: string;
  agent: string;
  detail: string;
  status: "completed" | "warning" | "failed";
  toolName: string;
  toolInput: Record<string, unknown>;
  toolOutput: Record<string, unknown>;
}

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

/** Semantic alias for {@link MarketVerdictCard}. */
export type MarketDecision = MarketVerdictCard;

export interface FdaRefusalEntry {
  importAlert: string;
  product: string;
  substance: string;
  origin: string;
  refusalDate: string;
  action: string;
}

export interface FdaRefusalsContext {
  source: "live-fda-api" | "local-fallback-cache";
  sourceLabel: string;
  checkedAt: string;
  activeAlerts: string[];
  recentRefusals: FdaRefusalEntry[];
}

/** Semantic alias for {@link AuditVerdictStatus}. */
export type ComplianceVerdict = AuditVerdictStatus;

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
}

/** Semantic alias for {@link AuditRunResult}. */
export type AuditResult = AuditRunResult;

export interface IncompleteDossierResponse {
  incompleteDossier: true;
  message: string;
  presentDocs: MandatoryDocKey[];
  missingDocs: MandatoryDocKey[];
}
