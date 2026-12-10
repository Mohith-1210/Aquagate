import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as auditPost } from "@/app/api/audit/route";
import * as fdaClient from "@/lib/compliance/fda-client";
import * as geminiOcrClient from "@/lib/extraction/gemini-ocr-client";
import type { AuditRunResult } from "@/types/audit";
import { buildFormDataRequest } from "./fixtures/pdf-dossier-fixtures";

function loadLotFiles(lotDir: string): File[] {
  const fullDir = path.resolve(process.cwd(), "samples", lotDir);
  return fs
    .readdirSync(fullDir)
    .filter((name) => name.endsWith(".pdf"))
    .sort()
    .map((name) => {
      const buf = fs.readFileSync(path.join(fullDir, name));
      return new File([new Uint8Array(buf)], name, { type: "application/pdf" });
    });
}

describe("Golden parity for lot-07-alternate-layout-blocked vs lot-01", () => {
  beforeAll(() => {
    vi.spyOn(fdaClient, "getLiveFdaRefusals").mockResolvedValue({
      source: "local-fallback-cache",
      sourceLabel: "FDA Import Refusals Offline Cache (Mocked)",
      checkedAt: "2026-11-30T10:00:00Z",
      activeAlerts: ["16-124", "16-127", "16-129"],
      recentRefusals: [],
    });
    vi.spyOn(geminiOcrClient, "runGeminiStructuredAndOcrExtraction").mockResolvedValue(null);
    vi.spyOn(geminiOcrClient, "runGeminiIsolatedDoc04Ocr").mockResolvedValue(null);
  });

  beforeEach(() => {
    vi.stubEnv("GEMINI_API_KEY", "");
  });

  afterAll(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("yields the exact same EXPORT BLOCKED verdict, markets, e-PHT age, and analyte findings as lot-01", async () => {
    const fd01 = new FormData();
    loadLotFiles("lot-01-blocked-lot-in-2026-0842").forEach((f) => fd01.append("files", f));
    const res01 = await auditPost(buildFormDataRequest("/api/audit", fd01, "203.0.113.201"));
    expect(res01.status).toBe(200);
    const body01 = (await res01.json()) as AuditRunResult;

    const fd07 = new FormData();
    loadLotFiles("lot-07-alternate-layout-blocked").forEach((f) => fd07.append("files", f));
    const res07 = await auditPost(buildFormDataRequest("/api/audit", fd07, "203.0.113.202"));
    expect(res07.status).toBe(200);
    const body07 = (await res07.json()) as AuditRunResult;

    expect(body07.verdictLabel).toBe(body01.verdictLabel);
    expect(body07.verdictStatus).toBe(body01.verdictStatus);
    expect(body07.lotId).toBe(body01.lotId);
    expect(body07.farmId).toBe(body01.farmId);
    expect(body07.extracted.ePhtAgeDays).toBe(body01.extracted.ePhtAgeDays);
    expect(body07.markets.map((m) => ({ code: m.code, status: m.status }))).toEqual(
      body01.markets.map((m) => ({ code: m.code, status: m.status }))
    );
    const cap07 = body07.extracted.labAnalytesUgKg.find((a) => a.key === "chloramphenicol");
    expect(cap07?.measuredUgKg).toBe(0.22);
    expect(body07.integrityAlert?.detected).toBe(false);
  });
});
