import { afterEach, describe, expect, it, vi } from "vitest";
import { OPTIONS as verifyOptions, POST as verifyPost } from "@/app/api/verify/route";
import { evaluateCompliance } from "@/lib/compliance/compliance-engine";
import { evaluateIntegrityAndVerdict } from "@/lib/compliance/integrity-engine";
import {
  buildCanonicalCertificatePayload,
  computeSlotOrderedDocumentHashes,
  signCertificatePayload,
} from "@/lib/security/certificate-signing";
import { buildBaselineExtractedLot } from "./fixtures/audit-fixtures";

const ROUTE_TEST_KEY = "verify-route-signing-key-minimum-32-chars-ok";

function makeVerifyRequest(body: unknown, ip: string): Request {
  return new Request("http://localhost:3000/api/verify", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      origin: "http://localhost:3000",
      "x-real-ip": ip,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("M3 POST /api/verify Route Security & Status Matrix", () => {
  it("handles CORS preflight OPTIONS and returns all four verification statuses without leaking summaries", async () => {
    const preflight = verifyOptions(
      new Request("http://localhost:3000/api/verify", {
        method: "OPTIONS",
        headers: { origin: "http://localhost:3000" },
      })
    );
    expect(preflight.status).toBe(204);

    const lot = buildBaselineExtractedLot({ lotId: "LOT-RT-01" });
    const compliance = evaluateCompliance(lot);
    const integrity = evaluateIntegrityAndVerdict(lot, compliance);
    const payload = buildCanonicalCertificatePayload({
      extracted: lot,
      analytesMap: {},
      compliance,
      integrity,
      documentSha256: computeSlotOrderedDocumentHashes([]),
      issuedAt: "2026-12-01T12:00:00.000Z",
    });
    const signed = signCertificatePayload(payload, ROUTE_TEST_KEY);

    // 1. VALID
    vi.stubEnv("CERT_SIGNING_KEY", ROUTE_TEST_KEY);
    const resValid = await verifyPost(makeVerifyRequest({ code: signed.code }, "198.51.100.120"));
    expect(resValid.status).toBe(200);
    const validJson = (await resValid.json()) as { status: string; summary?: { lotId: string } };
    expect(validJson.status).toBe("VALID");
    expect(validJson.summary?.lotId).toBe("LOT-RT-01");

    // 2. TAMPERED (zero summary returned)
    const tamperedCode = `${signed.code.slice(0, -1)}${signed.code.endsWith("x") ? "y" : "x"}`;
    const resTampered = await verifyPost(makeVerifyRequest({ code: tamperedCode }, "198.51.100.121"));
    expect(resTampered.status).toBe(200);
    const tamperedJson = (await resTampered.json()) as { status: string; summary?: unknown };
    expect(tamperedJson.status).toBe("TAMPERED");
    expect(tamperedJson.summary).toBeUndefined();

    // 3. MALFORMED (zero summary returned)
    const resMalformed = await verifyPost(makeVerifyRequest({ code: "bad.code!" }, "198.51.100.122"));
    expect(resMalformed.status).toBe(200);
    const malformedJson = (await resMalformed.json()) as { status: string; summary?: unknown };
    expect(malformedJson.status).toBe("MALFORMED");
    expect(malformedJson.summary).toBeUndefined();

    // 4. UNSIGNED_SERVER (zero summary returned even for validly structured code)
    vi.stubEnv("CERT_SIGNING_KEY", "");
    const resUnsigned = await verifyPost(makeVerifyRequest({ code: signed.code }, "198.51.100.123"));
    expect(resUnsigned.status).toBe(200);
    const unsignedJson = (await resUnsigned.json()) as { status: string; summary?: unknown };
    expect(unsignedJson.status).toBe("UNSIGNED_SERVER");
    expect(unsignedJson.summary).toBeUndefined();
  });

  it("rejects malformed JSON, empty code, and >12000-char payloads with generic 400 errors and enforces rate limiting", async () => {
    vi.stubEnv("CERT_SIGNING_KEY", ROUTE_TEST_KEY);

    const emptyRes = await verifyPost(makeVerifyRequest({ code: "   " }, "198.51.100.124"));
    expect(emptyRes.status).toBe(400);
    const emptyErr = (await emptyRes.json()) as { error?: string };
    expect(emptyErr.error).toBe("Invalid verification code payload.");

    const oversizeRes = await verifyPost(makeVerifyRequest({ code: "a".repeat(12001) }, "198.51.100.125"));
    expect(oversizeRes.status).toBe(400);

    const invalidJsonRes = await verifyPost(makeVerifyRequest("{not-valid-json", "198.51.100.126"));
    expect(invalidJsonRes.status).toBe(400);
    const genericJsonErr = (await invalidJsonRes.json()) as { error?: string };
    expect(genericJsonErr.error).not.toMatch(/SyntaxError|Unexpected token/i);

    let hitRateLimit = false;
    for (let i = 0; i < 25; i++) {
      const res = await verifyPost(makeVerifyRequest({ code: "bad.code" }, "198.51.100.205"));
      if (res.status === 429) {
        expect(res.headers.get("Retry-After")).toBeTruthy();
        hitRateLimit = true;
        break;
      }
    }
    expect(hitRateLimit).toBe(true);
  });
});
