import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as auditPost } from "@/app/api/audit/route";
import { POST as verifyPost } from "@/app/api/verify/route";
import { evaluateCompliance } from "@/lib/compliance/compliance-engine";
import { evaluateIntegrityAndVerdict } from "@/lib/compliance/integrity-engine";
import { MANDATORY_DOC_KEYS } from "@/lib/extraction/doc-taxonomy";
import { extractDocumentTextTier1 } from "@/lib/extraction/pdf-text-tier1";
import { buildAuditPdfDocument } from "@/lib/report/report-pdf";
import {
  buildCanonicalCertificatePayload,
  computeSlotOrderedDocumentHashes,
  signCertificatePayload,
  verifyCertificateCode,
} from "@/lib/security/certificate-signing";
import {
  CERT_MARKER_BEGIN,
  CERT_MARKER_END,
  extractVerificationCodeFromText,
  wrapVerificationCode,
} from "@/lib/security/verification-code-parser";
import type { AuditRunResult } from "@/types/audit";
import { buildBaselineExtractedLot } from "./fixtures/audit-fixtures";
import { buildFormDataRequest } from "./fixtures/pdf-dossier-fixtures";

const TEST_SIGNING_KEY = "unit-test-hmac-signing-key-32-chars-minimum-01";
const WRONG_SIGNING_KEY = "different-hmac-signing-key-32-chars-minimum-99";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("M3 Certificate Signing & Cryptographic Verification", () => {
  it("canonicalizes deterministically, round-trips sign/verify, and detects every single-byte tamper", () => {
    const lot = buildBaselineExtractedLot({ lotId: "LOT-SIGN-001", ePhtAgeDays: 8 });
    const compliance = evaluateCompliance(lot);
    const integrity = evaluateIntegrityAndVerdict(lot, compliance);
    const fakeBuffers = MANDATORY_DOC_KEYS.map((docType, idx) => ({
      docType,
      buffer: Buffer.from(`synthetic-doc-${idx}`),
    }));
    const documentSha256 = computeSlotOrderedDocumentHashes(fakeBuffers);
    const issuedAt = "2026-12-01T10:00:00.000Z";

    const payloadA = buildCanonicalCertificatePayload({
      extracted: lot,
      analytesMap: {},
      compliance,
      integrity,
      documentSha256,
      issuedAt,
    });
    const payloadB = buildCanonicalCertificatePayload({
      extracted: lot,
      analytesMap: {},
      compliance,
      integrity,
      documentSha256,
      issuedAt,
    });

    expect(JSON.stringify(payloadA)).toBe(JSON.stringify(payloadB));

    const signedA = signCertificatePayload(payloadA, TEST_SIGNING_KEY);
    const signedB = signCertificatePayload(payloadB, TEST_SIGNING_KEY);
    expect(signedA.signed).toBe(true);
    expect(signedA.code).toBe(signedB.code);

    const validRes = verifyCertificateCode(signedA.code, TEST_SIGNING_KEY);
    expect(validRes.status).toBe("VALID");
    expect(validRes.summary?.lotId).toBe("LOT-SIGN-001");
    expect(validRes.summary?.verdict).toBe("CLEARED FOR EXPORT");
    expect(validRes.summary?.issuedAt).toBe(issuedAt);
    expect(validRes.summary?.documentSha256).toEqual(documentSha256);

    // Wrong key -> TAMPERED (no summary leak)
    const wrongKeyRes = verifyCertificateCode(signedA.code, WRONG_SIGNING_KEY);
    expect(wrongKeyRes.status).toBe("TAMPERED");
    expect(wrongKeyRes.summary).toBeUndefined();

    // Flip 1 character of signature -> TAMPERED
    const dotIdx = signedA.code.indexOf(".");
    const payloadPart = signedA.code.slice(0, dotIdx);
    const sigPart = signedA.code.slice(dotIdx + 1);
    const flippedSigChar = sigPart[0] === "A" ? "B" : "A";
    const tamperedSig = `${payloadPart}.${flippedSigChar}${sigPart.slice(1)}`;
    expect(verifyCertificateCode(tamperedSig, TEST_SIGNING_KEY)).toEqual({ status: "TAMPERED" });

    // Flip 1 character inside verdict -> TAMPERED
    const decoded = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8")) as {
      verdict: string;
    };
    const mutatedJson = JSON.stringify({ ...decoded, verdict: "EXPORT BLOCKED" });
    const mutatedPayloadCode = `${Buffer.from(mutatedJson, "utf8").toString("base64url")}.${sigPart}`;
    expect(verifyCertificateCode(mutatedPayloadCode, TEST_SIGNING_KEY)).toEqual({ status: "TAMPERED" });

    // Mutate 1 character of a documentSha256 hash -> TAMPERED
    const mutatedHashPayload = {
      ...payloadA,
      documentSha256: [
        `${documentSha256[0]?.slice(0, 63)}${documentSha256[0]?.endsWith("a") ? "b" : "a"}`,
        ...documentSha256.slice(1),
      ],
    };
    const mutatedHashCode = `${Buffer.from(JSON.stringify(mutatedHashPayload), "utf8").toString("base64url")}.${sigPart}`;
    expect(verifyCertificateCode(mutatedHashCode, TEST_SIGNING_KEY)).toEqual({ status: "TAMPERED" });
  });

  it("handles unconfigured signing keys cleanly (UNSIGNED / UNSIGNED_SERVER) and rejects malformed/oversized codes", () => {
    const lot = buildBaselineExtractedLot();
    const compliance = evaluateCompliance(lot);
    const integrity = evaluateIntegrityAndVerdict(lot, compliance);
    const documentSha256 = computeSlotOrderedDocumentHashes([]);
    const payload = buildCanonicalCertificatePayload({
      extracted: lot,
      analytesMap: {},
      compliance,
      integrity,
      documentSha256,
      issuedAt: "2026-12-01T10:00:00.000Z",
    });

    const unsigned = signCertificatePayload(payload, "");
    expect(unsigned.signed).toBe(false);
    expect(unsigned.code.endsWith(".UNSIGNED")).toBe(true);

    // Server without key returns UNSIGNED_SERVER with zero summary
    const unsignedCheck = verifyCertificateCode(unsigned.code, "");
    expect(unsignedCheck).toEqual({ status: "UNSIGNED_SERVER" });
    expect(unsignedCheck.summary).toBeUndefined();

    // Server WITH key rejects UNSIGNED token as TAMPERED
    expect(verifyCertificateCode(unsigned.code, TEST_SIGNING_KEY)).toEqual({ status: "TAMPERED" });

    // Malformed & oversized tokens
    expect(verifyCertificateCode("", TEST_SIGNING_KEY)).toEqual({ status: "MALFORMED" });
    expect(verifyCertificateCode("no-separator", TEST_SIGNING_KEY)).toEqual({ status: "MALFORMED" });
    expect(verifyCertificateCode("invalid!chars.sig", TEST_SIGNING_KEY)).toEqual({ status: "MALFORMED" });
    expect(
      verifyCertificateCode(`${Buffer.from('{"v":1}').toString("base64url")}.abc`, TEST_SIGNING_KEY)
    ).toEqual({ status: "MALFORMED" });
    expect(verifyCertificateCode("a".repeat(12005), TEST_SIGNING_KEY)).toEqual({ status: "MALFORMED" });
  });

  it("wraps verification codes at 76 chars and parses delimited PDF text tolerating line breaks", () => {
    const rawCode = `${"A".repeat(150)}.${"B".repeat(43)}`;
    const wrapped = wrapVerificationCode(rawCode, 76);
    for (const line of wrapped.split("\n")) {
      expect(line.length).toBeLessThanOrEqual(76);
    }
    const pdfLike = `Header noise\n${CERT_MARKER_BEGIN}\n${wrapped.split("\n").join("  \r\n ")}\n${CERT_MARKER_END}\nFooter`;
    expect(extractVerificationCodeFromText(pdfLike)).toBe(rawCode);
    expect(extractVerificationCodeFromText("No markers or token here!")).toBeNull();
  });

  it("integration: /api/audit -> real jsPDF -> unpdf extraction -> POST /api/verify -> VALID & tampered -> TAMPERED", async () => {
    vi.stubEnv("CERT_SIGNING_KEY", TEST_SIGNING_KEY);

    const lotDir = path.resolve(process.cwd(), "samples", "lot-01-blocked-lot-in-2026-0842");
    const fileNames = [
      "01_CAA_Farm_ID.pdf",
      "02_Hatchery_Seed_Cert.pdf",
      "03_Farm_Input_Medicine_Log.pdf",
      "04_MPEDA_ePHT_Lab_Report.pdf",
      "05_Harvest_Batch_Slip.pdf",
    ];
    const fd = new FormData();
    const slotEntries: Array<[string, string]> = [];
    fileNames.forEach((name, idx) => {
      const buf = fs.readFileSync(path.join(lotDir, name));
      fd.append("files", new File([new Uint8Array(buf)], name, { type: "application/pdf" }));
      const key = MANDATORY_DOC_KEYS.at(idx);
      if (key) slotEntries.push([name, key]);
    });
    fd.set("slotMap", JSON.stringify(Object.fromEntries(slotEntries)));

    const auditRes = await auditPost(buildFormDataRequest("/api/audit", fd, "198.51.100.77"));
    expect(auditRes.status).toBe(200);
    const auditBody = (await auditRes.json()) as AuditRunResult;
    expect(auditBody.certificate?.signed).toBe(true);
    expect(auditBody.documentSha256?.length).toBe(5);

    const pdfDoc = await buildAuditPdfDocument(auditBody, {
      reviewerName: "Dr. R. Nair (QM)",
      attested: true,
    });
    const pdfBytes = Buffer.from(pdfDoc.output("arraybuffer"));
    const extracted = await extractDocumentTextTier1(pdfBytes, "application/pdf");
    const recoveredCode = extractVerificationCodeFromText(extracted.text);
    expect(recoveredCode).toBe(auditBody.certificate?.code);

    const verifyReq = new Request("http://localhost:3000/api/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        origin: "http://localhost:3000",
        "x-real-ip": "198.51.100.78",
      },
      body: JSON.stringify({ code: recoveredCode }),
    });
    const verifyRes = await verifyPost(verifyResReqFix(verifyReq));
    expect(verifyRes.status).toBe(200);
    const verifyBody = (await verifyRes.json()) as {
      status: string;
      summary?: { verdict: string; documentSha256: string[] };
    };
    expect(verifyBody.status).toBe("VALID");
    expect(verifyBody.summary?.verdict).toBe("EXPORT BLOCKED");
    expect(verifyBody.summary?.documentSha256).toEqual(auditBody.documentSha256);

    // Mutate one character inside the recovered code payload -> TAMPERED
    const dot = recoveredCode?.indexOf(".") ?? -1;
    expect(dot).toBeGreaterThan(0);
    const pB64 = recoveredCode?.slice(0, dot) ?? "";
    const sB64 = recoveredCode?.slice(dot + 1) ?? "";
    const payloadObj = JSON.parse(Buffer.from(pB64, "base64url").toString("utf8")) as {
      verdict: string;
    };
    const forgedCode = `${Buffer.from(
      JSON.stringify({ ...payloadObj, verdict: "CLEARED FOR EXPORT" }),
      "utf8"
    ).toString("base64url")}.${sB64}`;

    const tamperedRes = await verifyPost(
      verifyResReqFix(
        new Request("http://localhost:3000/api/verify", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            origin: "http://localhost:3000",
            "x-real-ip": "198.51.100.79",
          },
          body: JSON.stringify({ code: forgedCode }),
        })
      )
    );
    expect(tamperedRes.status).toBe(200);
    const tamperedBody = (await tamperedRes.json()) as { status: string; summary?: unknown };
    expect(tamperedBody.status).toBe("TAMPERED");
    expect(tamperedBody.summary).toBeUndefined();
  });

  it("derives marketsEligible from final integrity-adjusted verdicts and paginates oversized verification codes", async () => {
    const expiredLot = buildBaselineExtractedLot({ lotId: "LOT-HOLD-SIG", ePhtAgeDays: 25 });
    const compHold = evaluateCompliance(expiredLot);
    const intHold = evaluateIntegrityAndVerdict(expiredLot, compHold);
    const holdPayload = buildCanonicalCertificatePayload({
      extracted: expiredLot,
      analytesMap: {},
      compliance: compHold,
      integrity: intHold,
      documentSha256: computeSlotOrderedDocumentHashes([]),
      issuedAt: "2026-12-01T10:00:00.000Z",
    });
    expect(intHold.verdict).toBe("HOLD — RE-CERTIFICATION REQUIRED");
    expect(holdPayload.marketsEligible).toEqual({ usa: false, eu: false, japan: false, china: false });

    // Oversized > 50-line verification code paginates cleanly keeping both BEGIN and END markers intact
    const longAuditLot = buildBaselineExtractedLot({ lotId: "LOT-PAGINATE-01" });
    const comp = evaluateCompliance(longAuditLot);
    const integrity = evaluateIntegrityAndVerdict(longAuditLot, comp);
    const bigAudit: AuditRunResult = {
      id: "AUDIT-PAGINATE-1",
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
      created_by: "test",
      updated_by: "test",
      deleted_at: null,
      lotId: longAuditLot.lotId,
      farmId: longAuditLot.farmId,
      timestamp: "01 Dec 2026",
      countriesSummary: integrity.countriesSummary,
      verdictStatus: integrity.verdictStatus,
      verdictLabel: integrity.verdict,
      tone: integrity.tone,
      header: integrity.header,
      summary: integrity.summary,
      files: [],
      extracted: longAuditLot,
      steps: [],
      markets: comp.marketCards,
      preventedLossInrCr: 0,
      documentSha256: computeSlotOrderedDocumentHashes([]),
      certificate: {
        code: `${"A".repeat(4200)}.${"B".repeat(43)}`,
        signed: true,
      },
    };
    const pdfDoc = await buildAuditPdfDocument(bigAudit);
    expect(pdfDoc.getNumberOfPages()).toBeGreaterThanOrEqual(3);
    const extracted = await extractDocumentTextTier1(
      Buffer.from(pdfDoc.output("arraybuffer")),
      "application/pdf"
    );
    expect(extractVerificationCodeFromText(extracted.text)).toBe(bigAudit.certificate?.code);
  });
});

function verifyResReqFix(req: Request): Request {
  return req;
}
