/**
 * @module security/certificate-signing
 * Server-only HMAC-SHA256 certificate payload canonicalizer and constant-time verifier.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import pkg from "../../../package.json";
import regulatoryRules from "@/data/regulatory-rules.json";
import type { CanonicalAnalyteKey } from "@/lib/extraction/analyte-specs";
import { MANDATORY_DOC_KEYS } from "@/lib/extraction/doc-taxonomy";
import type { ComplianceEvaluationResult, MarketCode } from "@/lib/compliance/compliance-engine";
import type { IntegrityAndVerdictResult } from "@/lib/compliance/integrity-engine";
import type {
  CertificateVerificationResponse,
  ExtractedLotData,
  MandatoryDocKey,
  MarketVerdictCard,
} from "@/types/audit";

const MAX_CODE_CHARS = 12000;
const BASE64URL_CODE_RX = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/;

const CanonicalPayloadV1Schema = z.object({
  v: z.literal(1),
  lotId: z.string().min(1),
  farmId: z.string(),
  pondId: z.string(),
  species: z.string(),
  verdict: z.string().min(1),
  marketsEligible: z.object({
    usa: z.boolean(),
    eu: z.boolean(),
    japan: z.boolean(),
    china: z.boolean(),
  }),
  safeHarvestDate: z.string().nullable(),
  epht: z.object({
    issueDate: z.string(),
    harvestDate: z.string(),
    ageDays: z.number(),
  }),
  residues: z.array(
    z.object({
      analyte: z.string(),
      valueUgKg: z.union([z.number(), z.literal("ND")]),
      method: z.string(),
    })
  ),
  bannedDetected: z.array(z.string()),
  documentSha256: z.array(z.string().regex(/^[0-9a-f]{64}$/)).length(5),
  rulebookVersion: z.string(),
  appVersion: z.string(),
  issuedAt: z.string().min(1),
});

/** Canonical immutable snapshot payload signed into every AquaGate verification code. */
export type CanonicalCertificatePayload = z.infer<typeof CanonicalPayloadV1Schema>;

/** Computes exact SHA-256 hex digests for uploaded files ordered strictly by slots `01` through `05`. */
export function computeSlotOrderedDocumentHashes(
  entries: ReadonlyArray<{ docType: MandatoryDocKey; buffer: Buffer }>
): string[] {
  return MANDATORY_DOC_KEYS.map((slotKey) => {
    const match = entries.find((e) => e.docType === slotKey);
    if (!match) return "0".repeat(64);
    return createHash("sha256").update(match.buffer).digest("hex");
  });
}

function resolveResidueRows(
  extracted: ExtractedLotData,
  analytesMap: Partial<Record<CanonicalAnalyteKey, number>>
): CanonicalCertificatePayload["residues"] {
  if (extracted.labAnalytesUgKg.length > 0) {
    return extracted.labAnalytesUgKg.map((a) => ({
      analyte: a.key,
      valueUgKg: a.measuredUgKg > 0 ? a.measuredUgKg : ("ND" as const),
      method: "LC-MS/MS",
    }));
  }
  return Object.entries(analytesMap).map(([analyte, val]) => ({
    analyte,
    valueUgKg: typeof val === "number" && val > 0 ? val : ("ND" as const),
    method: "LC-MS/MS",
  }));
}

function isFinalMarketEligible(params: {
  code: MarketCode;
  compliance: ComplianceEvaluationResult;
  integrity: IntegrityAndVerdictResult;
  resolvedMarkets?: ReadonlyArray<MarketVerdictCard>;
}): boolean {
  const { code, compliance, integrity, resolvedMarkets } = params;
  if (resolvedMarkets) {
    return resolvedMarkets.find((m) => m.code === code)?.status === "Pass";
  }
  if (
    integrity.verdict === "HOLD — RE-CERTIFICATION REQUIRED" ||
    integrity.safeHarvestTimeline?.activeTreatmentWithdrawalHold
  ) {
    return false;
  }
  const marketsByCode = new Map(Object.entries(compliance.markets));
  return marketsByCode.get(code)?.status === "PASS";
}

/** Builds a deterministically ordered canonical V1 certificate payload ready for HMAC-SHA256 signing. */
export function buildCanonicalCertificatePayload(params: {
  extracted: ExtractedLotData;
  analytesMap: Partial<Record<CanonicalAnalyteKey, number>>;
  compliance: ComplianceEvaluationResult;
  integrity: IntegrityAndVerdictResult;
  documentSha256: string[];
  issuedAt: string;
  resolvedMarkets?: ReadonlyArray<MarketVerdictCard>;
}): CanonicalCertificatePayload {
  const { extracted, analytesMap, compliance, integrity, documentSha256, issuedAt, resolvedMarkets } = params;
  const checkEligible = (code: MarketCode) =>
    isFinalMarketEligible({ code, compliance, integrity, resolvedMarkets });

  return {
    v: 1,
    lotId: extracted.lotId,
    farmId: extracted.farmId,
    pondId: extracted.pondNumber,
    species: extracted.species,
    verdict: integrity.verdict,
    marketsEligible: {
      usa: checkEligible("USA"),
      eu: checkEligible("EU"),
      japan: checkEligible("Japan"),
      china: checkEligible("China"),
    },
    safeHarvestDate: integrity.safeHarvestTimeline?.earliestSafeHarvestDate ?? null,
    epht: {
      issueDate: extracted.ephtIssueDate ?? "",
      harvestDate: extracted.harvestDate ?? "",
      ageDays: integrity.ephtAgeDays,
    },
    residues: resolveResidueRows(extracted, analytesMap),
    bannedDetected: compliance.bannedFindings.map((b) => b.name),
    documentSha256: [...documentSha256],
    rulebookVersion: regulatoryRules.schemaVersion,
    appVersion: pkg.version,
    issuedAt,
  };
}

/** Serializes a canonical payload and signs it with HMAC-SHA256 when `signingKey` is configured. */
export function signCertificatePayload(
  payload: CanonicalCertificatePayload,
  signingKey: string
): { code: string; signed: boolean } {
  const canonicalJson = JSON.stringify(payload);
  const payloadB64 = Buffer.from(canonicalJson, "utf8").toString("base64url");
  if (!signingKey) {
    return { code: `${payloadB64}.UNSIGNED`, signed: false };
  }
  const signature = createHmac("sha256", signingKey).update(canonicalJson, "utf8").digest("base64url");
  return { code: `${payloadB64}.${signature}`, signed: true };
}

/**
 * Verifies an encoded AquaGate verification code against the configured server `CERT_SIGNING_KEY`
 * using constant-time HMAC-SHA256 comparison. Returns summary data strictly when `VALID`.
 */
export function verifyCertificateCode(code: string, signingKey: string): CertificateVerificationResponse {
  if (!code || code.length > MAX_CODE_CHARS) return { status: "MALFORMED" };
  const match = BASE64URL_CODE_RX.exec(code.trim());
  if (!match?.[1] || !match[2]) return { status: "MALFORMED" };

  const [, payloadB64, sigB64] = match;
  let canonicalJson = "";
  let parsed: CanonicalCertificatePayload;
  try {
    canonicalJson = Buffer.from(payloadB64, "base64url").toString("utf8");
    if (Buffer.from(canonicalJson, "utf8").toString("base64url") !== payloadB64) {
      return { status: "MALFORMED" };
    }
    const check = CanonicalPayloadV1Schema.safeParse(JSON.parse(canonicalJson));
    if (!check.success) return { status: "MALFORMED" };
    parsed = check.data;
  } catch {
    return { status: "MALFORMED" };
  }

  if (!signingKey) {
    return { status: "UNSIGNED_SERVER" };
  }

  const expectedSig = createHmac("sha256", signingKey).update(canonicalJson, "utf8").digest("base64url");
  const sigBuf = Buffer.from(sigB64, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    return { status: "TAMPERED" };
  }

  return {
    status: "VALID",
    summary: {
      lotId: parsed.lotId,
      verdict: parsed.verdict,
      issuedAt: parsed.issuedAt,
      documentSha256: parsed.documentSha256,
    },
  };
}
