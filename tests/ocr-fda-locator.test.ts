import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getLiveFdaRefusals, normalizeLiveFdaRows } from "@/lib/compliance/fda-client";
import { parseLotDossierDeterministic } from "@/lib/extraction/deterministic-parser";
import {
  buildPdfLineClusters,
  locateBestTextBoxAcrossPages,
  type CandidateQuery,
} from "@/lib/extraction/pdf-text-locator";
import type { Tier1ExtractedDoc } from "@/lib/extraction/pdf-text-tier1";

const mockGenerateContent = vi.fn();

vi.mock("@google/genai", () => ({
  GoogleGenAI: class MockGoogleGenAI {
    models = {
      generateContent: mockGenerateContent,
    };
  },
}));

describe("Gemini OCR client, FDA Import Refusals client, and PDF text locator", () => {
  beforeEach(() => {
    mockGenerateContent.mockReset();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("extracts valid JSON via runGeminiStructuredAndOcrExtraction and runGeminiIsolatedDoc04Ocr and handles malformed/error responses", async () => {
    const { runGeminiIsolatedDoc04Ocr, runGeminiStructuredAndOcrExtraction } =
      await import("@/lib/extraction/gemini-ocr-client");

    const digitalDoc: Tier1ExtractedDoc = {
      file: new File([Buffer.from("%PDF-1.4\nhello")], "01_CAA_Farm_ID.pdf", { type: "application/pdf" }),
      buffer: Buffer.from("%PDF-1.4\nhello"),
      mimeType: "application/pdf",
      docType: "caa_farm_id",
      extractedText: "CAA Farm Registration ID: AP-NL-2026-0042 Pond P-01",
      totalPages: 1,
      isDigitalText: true,
    };
    const scannedDoc: Tier1ExtractedDoc = {
      file: new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], "04_ePHT.png", {
        type: "image/png",
      }),
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      mimeType: "image/png",
      docType: "mpeda_epht",
      extractedText: "",
      totalPages: 1,
      isDigitalText: false,
    };

    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        lotId: "LOT-IN-2026-TEST",
        farmId: "AP-NL-2026-0042",
        pondNumber: "P-01",
        species: "Litopenaeus vannamei",
        harvestDate: "2026-11-30",
        harvestDateKind: "planned",
        tonnageMt: 4.5,
        tonnageVerifiedFromHarvestWeight: true,
        labAnalytesUgKg: [
          {
            key: "chloramphenicol",
            name: "Chloramphenicol",
            measuredUgKg: 0,
            readingStatus: "nd",
            explicitlyPrinted: true,
            docId: "doc-2",
            sourceSlot: "mpeda_epht",
          },
        ],
      }),
    });

    const structured = await runGeminiStructuredAndOcrExtraction([digitalDoc, scannedDoc], "test-key");
    expect(structured?.lotId).toBe("LOT-IN-2026-TEST");
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);

    // Malformed JSON or empty string returns null instead of throwing
    mockGenerateContent.mockResolvedValueOnce({ text: "{invalid-json" });
    expect(await runGeminiStructuredAndOcrExtraction([digitalDoc], "test-key")).toBeNull();
    mockGenerateContent.mockResolvedValueOnce({ text: "   " });
    expect(await runGeminiStructuredAndOcrExtraction([digitalDoc], "test-key")).toBeNull();

    // Isolated Doc 04 OCR happy path + Schema reject fallback
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        ephtCertId: "EPHT-881",
        ephtIssueDate: "2026-11-22",
        labAnalytesUgKg: [
          {
            key: "oxytetracycline",
            name: "Oxytetracycline",
            measuredUgKg: 140,
            readingStatus: "numeric",
            explicitlyPrinted: true,
            docId: "doc-4",
            sourceSlot: "mpeda_epht",
          },
        ],
      }),
    });
    const isolated = await runGeminiIsolatedDoc04Ocr(scannedDoc, "doc-4", "test-key");
    expect(isolated?.ephtCertId).toBe("EPHT-881");

    mockGenerateContent.mockRejectedValue(new Error("Upstream failure"));
    expect(await runGeminiIsolatedDoc04Ocr(scannedDoc, "doc-4", "test-key")).toBeNull();
  });

  it("normalizes live US FDA OASIS rows cleanly and handles missing creds, live API, cache hit, and HTTP fallback", async () => {
    const valid = normalizeLiveFdaRows([
      {
        ProductCodeDescription: "SHRIMP, AQUACULTURE",
        RefusalCharges: "NITROFURAN",
        CountryName: "India",
        RefusalDate: "2026-10-15",
      },
      { ProductCodeDescription: "", RefusalCharges: "MISSING_PROD" },
      { ProductCodeDescription: "SHRIMP", RefusalCharges: "CHL", RefusalDate: "2026-10-12" },
    ]);
    expect(valid).toHaveLength(2);
    expect(valid[1]?.origin).toBe("Unknown origin");

    // First test HTTP error / empty fallback when credentials exist, plus cache expiration checks
    vi.stubEnv("FDA_DASHBOARD_USER", "test-user");
    vi.stubEnv("FDA_DASHBOARD_KEY", "test-key");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));

    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: [] }), { status: 500 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            Result: [
              {
                ProductCodeDescription: "FROZEN SHRIMP",
                RefusalCharges: "CHLORAMPHENICOL",
                CountryName: "India",
                RefusalDate: "2026-11-18",
              },
            ],
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal("fetch", fetchSpy);

    const degraded = await getLiveFdaRefusals(2);
    expect(degraded.source).toBe("local-fallback-cache");
    expect(degraded.recentRefusals).toHaveLength(2);

    // Advance past 5-min fallback TTL to fetch live rows
    vi.advanceTimersByTime(6 * 60 * 1000);
    const live = await getLiveFdaRefusals(3);
    expect(live.source).toBe("live-fda-api");
    expect(live.recentRefusals[0]?.substance).toBe("CHLORAMPHENICOL");

    // Within 15-min live TTL, served directly from memory cache (no extra fetch)
    const cachedLive = await getLiveFdaRefusals(1);
    expect(cachedLive.source).toBe("live-fda-api");
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    vi.useRealTimers();
  });

  it("clusters PDF word boxes into lines and locates context-verified text boxes across pages", () => {
    const utilTransform = (m1: number[], m2: number[]) => [
      (m1[0] ?? 1) * (m2[0] ?? 1),
      0,
      0,
      (m1[3] ?? 1) * (m2[3] ?? 1),
      (m1[4] ?? 0) + (m2[4] ?? 0),
      (m1[5] ?? 0) + (m2[5] ?? 0),
    ];
    const items = [
      { str: "Chloramphenicol", transform: [1, 0, 0, 1, 40, 100], width: 88, height: 12 },
      { str: "0.22 ug/kg", transform: [1, 0, 0, 1, 140, 101], width: 65, height: 12 },
      { str: "Limit: 0.15 ug/kg", transform: [1, 0, 0, 1, 40, 140], width: 95, height: 12 },
      { str: "1.50 ug/kg", transform: [1, 0, 0, 1, 40, 180], width: 60, height: 12 },
      { str: "", transform: [1, 0, 0, 1, 0, 0] },
    ];
    const lines = buildPdfLineClusters(items, [1, 0, 0, 1, 0, 0], 1, utilTransform);
    expect(lines).toHaveLength(3);
    expect(lines[0]?.text).toContain("Chloramphenicol 0.22 ug/kg");

    const pages = [{ pageNumber: 1, viewportWidth: 600, viewportHeight: 800, lines, hasTextLayer: true }];
    const queries: CandidateQuery[] = [
      { term: "0.15", tagLabel: "Measured", tone: "crimson", excludeLineRx: /Limit:/i },
      { term: "0.22", tagLabel: "CAP Finding", tone: "crimson", contextRx: /Chloramphenicol/i },
    ];
    const hit = locateBestTextBoxAcrossPages(pages, queries, 2);
    expect(hit).not.toBeNull();
    expect(hit?.tagLabel).toBe("CAP Finding");
    expect(hit?.matchedText).toBe("0.22");
    expect(hit?.numPages).toBe(2);

    // Token-boundary prevention: "50" inside "1.50" should NOT match standalone "50"
    const boundaryMiss = locateBestTextBoxAcrossPages(
      pages,
      [{ term: "50", tagLabel: "NoMatch", tone: "sage" }],
      1
    );
    expect(boundaryMiss).toBeNull();
    expect(locateBestTextBoxAcrossPages([], queries, 1)).toBeNull();
    expect(parseLotDossierDeterministic([]).extracted.ePhtAgeDays).toBe(-1);
  });
});
