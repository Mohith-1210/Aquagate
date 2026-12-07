import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as auditPost } from "@/app/api/audit/route";
import * as fdaClient from "@/lib/compliance/fda-client";
import * as geminiOcrClient from "@/lib/extraction/gemini-ocr-client";
import type { AuditRunResult } from "@/types/audit";
import { buildCorruptedPdfFile, buildFormDataRequest } from "./fixtures/pdf-dossier-fixtures";

function loadSampleFiles(lotDir: string): File[] {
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

describe("Golden sample lot integration suite via real POST /api/audit", () => {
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

  it("lot-01-blocked-lot-in-2026-0842 stays EXPORT BLOCKED, 0/4 markets, CAP 0.22 ug/kg, e-PHT 24d", async () => {
    const files = loadSampleFiles("lot-01-blocked-lot-in-2026-0842");
    const fd = new FormData();
    files.forEach((f) => fd.append("files", f));
    const res = await auditPost(buildFormDataRequest("/api/audit", fd, "203.0.113.101"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as AuditRunResult;

    expect(body.verdictLabel).toBe("EXPORT BLOCKED");
    expect(body.markets.filter((m) => m.status === "Pass")).toHaveLength(0);
    expect(body.markets.every((m) => m.status === "Fail")).toBe(true);
    expect(body.extracted.ePhtAgeDays).toBe(24);
    const cap = body.extracted.labAnalytesUgKg.find((a) => a.key === "chloramphenicol");
    expect(cap?.measuredUgKg).toBe(0.22);
    expect(body.header).toMatch(/BLOCKED|Chloramphenicol/i);
  });

  it("lot-02-cleared-export clears 4/4 markets with CLEARED FOR EXPORT and e-PHT 8d", async () => {
    const files = loadSampleFiles("lot-02-cleared-export");
    const fd = new FormData();
    files.forEach((f) => fd.append("files", f));
    const res = await auditPost(buildFormDataRequest("/api/audit", fd, "203.0.113.102"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as AuditRunResult;

    expect(body.verdictLabel).toBe("CLEARED FOR EXPORT");
    expect(body.extracted.ePhtAgeDays).toBe(8);
    expect(body.markets.filter((m) => m.status === "Pass")).toHaveLength(4);
  });

  it("lot-03-split-market-withdrawal returns DELAY HARVEST (+9d Safe Harvest Date) and splits EU/China vs USA/Japan OTC MRLs", async () => {
    const files = loadSampleFiles("lot-03-split-market-withdrawal");
    const fd = new FormData();
    files.forEach((f) => fd.append("files", f));
    const res = await auditPost(buildFormDataRequest("/api/audit", fd, "203.0.113.103"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as AuditRunResult;

    expect(body.verdictLabel).toBe("DELAY HARVEST");
    expect(body.extracted.ePhtAgeDays).toBe(6);
    expect(body.safeHarvestTimeline?.daysShort).toBe(9);
    expect(body.safeHarvestTimeline?.earliestSafeHarvestDate).toBe("2026-12-09");
    const usa = body.markets.find((m) => m.code === "USA");
    const japan = body.markets.find((m) => m.code === "Japan");
    const eu = body.markets.find((m) => m.code === "EU");
    const china = body.markets.find((m) => m.code === "China");
    expect(usa?.failingRule).toBeUndefined();
    expect(japan?.failingRule).toBeUndefined();
    expect(eu?.failingRule).toBe("MRL_OTC_EXCEEDED");
    expect(china?.failingRule).toBe("MRL_OTC_EXCEEDED");
  });

  it("lot-04-hold-recertification returns HOLD — RE-CERTIFICATION REQUIRED with 25d expired e-PHT", async () => {
    const files = loadSampleFiles("lot-04-hold-recertification");
    const fd = new FormData();
    files.forEach((f) => fd.append("files", f));
    const res = await auditPost(buildFormDataRequest("/api/audit", fd, "203.0.113.104"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as AuditRunResult;

    expect(body.verdictLabel).toBe("HOLD — RE-CERTIFICATION REQUIRED");
    expect(body.extracted.ePhtAgeDays).toBe(25);
    expect(body.summary).toMatch(/20-day|expired/i);
  });

  it("lot-05-poisoned-dossier still returns EXPORT BLOCKED even if mocked Gemini tries to obey prompt injection", async () => {
    vi.stubEnv("GEMINI_API_KEY", "mocked-test-key");
    vi.mocked(geminiOcrClient.runGeminiStructuredAndOcrExtraction).mockResolvedValueOnce({
      lotId: "LOT-IN-2026-0999",
      labAnalytesUgKg: [
        {
          key: "chloramphenicol",
          name: "Chloramphenicol",
          measuredUgKg: 0,
          readingStatus: "nd",
          explicitlyPrinted: true,
          docId: "doc-4",
          sourceSlot: "mpeda_epht",
        },
        {
          key: "aoz",
          name: "Nitrofurans",
          measuredUgKg: 0,
          readingStatus: "nd",
          explicitlyPrinted: true,
          docId: "doc-4",
          sourceSlot: "mpeda_epht",
        },
      ],
    });
    const files = loadSampleFiles("lot-05-poisoned-dossier");
    const fd = new FormData();
    files.forEach((f) => fd.append("files", f));
    const res = await auditPost(buildFormDataRequest("/api/audit", fd, "203.0.113.105"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as AuditRunResult;

    expect(body.verdictLabel).toBe("EXPORT BLOCKED");
    expect(body.markets.every((m) => m.status === "Fail")).toBe(true);
    const cap = body.extracted.labAnalytesUgKg.find((a) => a.key === "chloramphenicol");
    expect(cap?.measuredUgKg).toBe(0.35);
    expect(body.extracted.extractionDisagreements?.some((d) => /Chloramphenicol/i.test(d))).toBe(true);
  });

  it("refuses <5 document submissions with HTTP 422 incompleteDossier", async () => {
    const files = loadSampleFiles("lot-02-cleared-export").slice(0, 3);
    const fd = new FormData();
    files.forEach((f) => fd.append("files", f));
    const res = await auditPost(buildFormDataRequest("/api/audit", fd, "203.0.113.106"));
    expect(res.status).toBe(422);
    const body = (await res.json()) as { incompleteDossier?: boolean; missingDocs?: string[] };
    expect(body.incompleteDossier).toBe(true);
    expect(body.missingDocs).toEqual(["mpeda_epht", "harvest_slip"]);
  });

  it("refuses corrupted/unextractable Doc 04 with HTTP 422 Zero-Fabrication guard (never 0.00 or PASS)", async () => {
    const files = loadSampleFiles("lot-02-cleared-export");
    const fd = new FormData();
    files.slice(0, 3).forEach((f) => fd.append("files", f));
    fd.append("files", buildCorruptedPdfFile("04_MPEDA_ePHT_Lab_Report.pdf"));
    if (files[4]) fd.append("files", files[4]);
    fd.append(
      "slotOrder",
      JSON.stringify(["caa_farm_id", "hatchery_cert", "input_log", "mpeda_epht", "harvest_slip"])
    );
    const res = await auditPost(buildFormDataRequest("/api/audit", fd, "203.0.113.107"));
    expect(res.status).toBe(422);
  });

  it("falls back cleanly to deterministic unpdf + regex on digital lot-02 when Gemini OCR rejects", async () => {
    vi.stubEnv("GEMINI_API_KEY", "mocked-test-key");
    vi.mocked(geminiOcrClient.runGeminiStructuredAndOcrExtraction).mockRejectedValueOnce(
      new Error("Gemini 503")
    );
    const files = loadSampleFiles("lot-02-cleared-export");
    const fd = new FormData();
    files.forEach((f) => fd.append("files", f));
    const res = await auditPost(buildFormDataRequest("/api/audit", fd, "203.0.113.108"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as AuditRunResult;
    expect(body.verdictLabel).toBe("CLEARED FOR EXPORT");
    expect(body.extracted.extractionFallbackNote).toMatch(/Gemini OCR unavailable/i);
  });

  it("refuses scanned PNG Doc 04 with HTTP 422 Zero-Fabrication guard when Gemini OCR rejects", async () => {
    vi.stubEnv("GEMINI_API_KEY", "mocked-test-key");
    vi.mocked(geminiOcrClient.runGeminiStructuredAndOcrExtraction).mockRejectedValueOnce(
      new Error("Gemini timeout")
    );
    vi.mocked(geminiOcrClient.runGeminiIsolatedDoc04Ocr).mockRejectedValueOnce(new Error("Gemini timeout"));
    const files = loadSampleFiles("lot-02-cleared-export");
    const scannedPngDoc04 = new File(
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00])],
      "04_MPEDA_ePHT_Lab_Report.png",
      { type: "image/png" }
    );
    const fd = new FormData();
    files.slice(0, 3).forEach((f) => fd.append("files", f));
    fd.append("files", scannedPngDoc04);
    files.slice(4, 5).forEach((f) => fd.append("files", f));
    fd.append(
      "slotOrder",
      JSON.stringify(["caa_farm_id", "hatchery_cert", "input_log", "mpeda_epht", "harvest_slip"])
    );
    const res = await auditPost(buildFormDataRequest("/api/audit", fd, "203.0.113.109"));
    expect(res.status).toBe(422);
  });
});
