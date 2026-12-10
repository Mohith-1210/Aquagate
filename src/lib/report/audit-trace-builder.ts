import { createHash, randomUUID } from "node:crypto";
import rules from "@/data/regulatory-rules.json";
import type { ComplianceEvaluationResult } from "@/lib/compliance/compliance-engine";
import type { IntegrityAndVerdictResult } from "@/lib/compliance/integrity-engine";
import type { CanonicalAnalyteKey } from "@/lib/extraction/deterministic-parser";
import type { ExtractedDocBufferEntry } from "@/lib/extraction/pdf-text-tier1";
import {
  buildCanonicalCertificatePayload,
  computeSlotOrderedDocumentHashes,
  signCertificatePayload,
} from "@/lib/security/certificate-signing";
import { getServerEnv } from "@/lib/security/env";
import { sanitizeText } from "@/lib/security/security";
import type {
  AgentTraceStep,
  AuditRunResult,
  ExtractedLotData,
  FdaRefusalsContext,
  FieldProvenance,
  MarketVerdictCard,
} from "@/types/audit";

/** Formats the current timestamp in IST (`DD MMM YYYY · HH:MM IST`) for UI headers and certificates. */
export function formatIstNow(): string {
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

function resolveMarketsForVerdict(
  compliance: ComplianceEvaluationResult,
  integrity: IntegrityAndVerdictResult
): MarketVerdictCard[] {
  if (integrity.verdict === "HOLD — RE-CERTIFICATION REQUIRED") {
    return compliance.marketCards.map((c: MarketVerdictCard) => {
      if (c.status === "Pass") {
        return {
          ...c,
          status: "Fail",
          tone: "crimson",
          reason: `Residue screen passed (${c.measured}), HELD pending dossier verification (${integrity.countriesSummary})`,
        };
      }
      if (c.status === "Delay") {
        return {
          ...c,
          status: "Fail",
          tone: "crimson",
          reason: `${c.reason}; HELD pending dossier verification (${integrity.countriesSummary})`,
        };
      }
      return c;
    });
  }

  if (integrity.safeHarvestTimeline?.activeTreatmentWithdrawalHold) {
    const drugName = integrity.safeHarvestTimeline.drugName;
    return compliance.marketCards.map((c: MarketVerdictCard) =>
      c.status === "Pass"
        ? {
            ...c,
            status: "Delay",
            tone: "ochre",
            reason: `Residue screen passed (${c.measured}), HELD ${integrity.safeHarvestDelayDays}d pending active ${drugName} withdrawal completion`,
          }
        : c
    );
  }
  return compliance.marketCards;
}

function resolveIntegrityStepDetail(integrity: IntegrityAndVerdictResult, passCount: number): string {
  if (integrity.crossDocMismatch) {
    return `Integrity mismatch detected (${integrity.integrityAlert.conflicts.length} conflict) -> ${integrity.verdict}`;
  }
  if (integrity.safeHarvestDelayDays > 0) {
    return `${integrity.verdict} (${integrity.safeHarvestDelayDays}d delay -> ${integrity.safeHarvestDate}) · ${passCount}/4 PASS`;
  }
  return `Cross-doc verified · e-PHT ${integrity.ephtAgeDays}d (${integrity.ephtExpired ? "EXPIRED" : "VALID"}) -> ${integrity.verdict}`;
}

function resolveIntegrityStepStatus(integrity: IntegrityAndVerdictResult): AgentTraceStep["status"] {
  if (integrity.verdict === "EXPORT BLOCKED" || integrity.verdict === "HOLD — RE-CERTIFICATION REQUIRED") {
    return "failed";
  }
  return integrity.verdict === "DELAY HARVEST" ? "warning" : "completed";
}

function resolveComplianceStepStatus(
  compliance: ComplianceEvaluationResult,
  integrity: IntegrityAndVerdictResult
): AgentTraceStep["status"] {
  if (compliance.caaBannedDetected || !compliance.ephtValid) return "failed";
  return integrity.failingMarkets.length > 0 ? "warning" : "completed";
}

function buildAgent1Step(params: {
  extracted: ExtractedLotData;
  classifiedEntries: ExtractedDocBufferEntry[];
  filesCount: number;
  ephtAgeDays: number;
  analytesMap: Record<CanonicalAnalyteKey, number>;
}): AgentTraceStep {
  const { extracted, classifiedEntries, filesCount, ephtAgeDays, analytesMap } = params;
  const warnings = extracted.securityWarnings ?? [];
  const warningSuffix = warnings.length > 0 ? ` · Security: ${warnings.join("; ")}` : "";
  const hasWarnings = warnings.length > 0 || Boolean(extracted.extractionDisagreements?.length);
  return {
    id: "agent-1",
    agent: "Agent 1 — 3-Tier PDF Extractor (unpdf + Gemini + Regex)",
    detail: `Extracted ${filesCount} records (${extracted.extractionSource}) · Lot ${extracted.lotId} · Farm ${extracted.farmId} · CAP ${analytesMap.chloramphenicol.toFixed(2)} µg/kg · OTC ${analytesMap.oxytetracycline.toFixed(1)} µg/kg · e-PHT ${ephtAgeDays}d${warningSuffix}`,
    status: hasWarnings ? "warning" : "completed",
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
      ephtAgeDays,
      inputsUsed: extracted.inputsUsed,
      analytesUgKg: {
        chloramphenicol: analytesMap.chloramphenicol,
        nitrofurans: analytesMap.nitrofurans,
        malachite_green: analytesMap.malachite_green,
        oxytetracycline: analytesMap.oxytetracycline,
      },
      pageCitations: extracted.pageCitations,
      extractionDisagreements: extracted.extractionDisagreements,
      extractionFallbackNote: extracted.extractionFallbackNote,
      securityWarnings: warnings.length > 0 ? warnings : undefined,
    },
  };
}

function buildAgent2Step(
  compliance: ComplianceEvaluationResult,
  integrity: IntegrityAndVerdictResult,
  fdaStatus: FdaRefusalsContext
): AgentTraceStep {
  return {
    id: "agent-2",
    agent: "Agent 2 — Deterministic 4-Market Compliance Engine",
    detail: `USA: ${compliance.markets.USA.status} | EU: ${compliance.markets.EU.status} | Japan: ${compliance.markets.Japan.status} | China: ${compliance.markets.China.status} (FDA Refusals: ${fdaStatus.source})`,
    status: resolveComplianceStepStatus(compliance, integrity),
    toolName: "evaluate_compliance",
    toolInput: { rulebookVersion: rules.schemaVersion, ePhtAgeDays: integrity.ephtAgeDays },
    toolOutput: {
      caaBannedDetected: compliance.caaBannedDetected,
      caaLegalCitation: compliance.caaLegalCitation,
      ephtValid: compliance.ephtValid,
      fdaImportAlertSource: fdaStatus.source,
      markets: Object.fromEntries(
        (
          [
            ["USA", compliance.markets.USA],
            ["EU", compliance.markets.EU],
            ["Japan", compliance.markets.Japan],
            ["China", compliance.markets.China],
          ] as const
        ).map(([code, m]) => [
          code,
          {
            status: m.status,
            failingRule: m.failingRule,
            measured: m.measuredDisplay,
            limit: m.limitDisplay,
            legalCitation: m.legalCitation,
          },
        ])
      ),
    },
  };
}

function buildAgent3And4Steps(
  extracted: ExtractedLotData,
  integrity: IntegrityAndVerdictResult,
  passCount: number,
  sha256Seal: string
): AgentTraceStep[] {
  return [
    {
      id: "agent-3",
      agent: "Agent 3 — Cross-Doc Integrity & Safe Harvest Calculator",
      detail: resolveIntegrityStepDetail(integrity, passCount),
      status: resolveIntegrityStepStatus(integrity),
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
        humanInTheLoopBoundary:
          "Advisory decision-support certificate; statutory release requires licensed Quality Manager / MPEDA attestation.",
      },
    },
  ];
}

/** Assembles the 4-agent explainable trace steps, SHA-256 tamper seal, and final `AuditRunResult`. */
export function buildAuditRunResult(params: {
  extracted: ExtractedLotData;
  analytesMap: Record<CanonicalAnalyteKey, number>;
  classifiedEntries: ExtractedDocBufferEntry[];
  filesUsed: string[];
  compliance: ComplianceEvaluationResult;
  integrity: IntegrityAndVerdictResult;
  fdaStatus: FdaRefusalsContext;
  provenance?: FieldProvenance[];
  signingKey?: string;
}): AuditRunResult {
  const {
    extracted,
    analytesMap,
    classifiedEntries,
    filesUsed,
    compliance,
    integrity,
    fdaStatus,
    provenance,
    signingKey,
  } = params;
  const auditId = randomUUID();
  const nowIso = new Date().toISOString();
  const resolvedMarkets = resolveMarketsForVerdict(compliance, integrity);
  const documentSha256 = computeSlotOrderedDocumentHashes(classifiedEntries);
  const canonicalPayload = buildCanonicalCertificatePayload({
    extracted,
    analytesMap,
    compliance,
    integrity,
    documentSha256,
    issuedAt: nowIso,
    resolvedMarkets,
  });
  const certificate = signCertificatePayload(
    canonicalPayload,
    signingKey !== undefined ? signingKey : getServerEnv().certSigningKey
  );

  const sealInput = JSON.stringify({
    id: auditId,
    lotId: extracted.lotId,
    farmId: extracted.farmId,
    verdictLabel: integrity.verdict,
    cap: analytesMap.chloramphenicol,
    nitro: analytesMap.nitrofurans,
    mg: analytesMap.malachite_green,
    otc: analytesMap.oxytetracycline,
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
    buildAgent1Step({
      extracted,
      classifiedEntries,
      filesCount: filesUsed.length,
      ephtAgeDays: integrity.ephtAgeDays,
      analytesMap,
    }),
    buildAgent2Step(compliance, integrity, fdaStatus),
    ...buildAgent3And4Steps(extracted, integrity, integrity.passingMarkets.length, sha256Seal),
  ];

  return {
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
    markets: resolvedMarkets,
    preventedLossInrCr: integrity.preventedLossInrCr,
    sha256Seal,
    fdaContext: fdaStatus,
    ...(provenance ? { provenance } : {}),
    documentSha256,
    certificate,
  };
}
