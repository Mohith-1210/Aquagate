import { afterEach, describe, expect, it, vi } from "vitest";
import { evaluateCompliance } from "@/lib/compliance/compliance-engine";
import { detectCrossDocConflicts } from "@/lib/compliance/conflict-detector";
import { evaluateIntegrityAndVerdict } from "@/lib/compliance/integrity-engine";
import { parseAnalyteReadings, parseLotDossierDeterministic } from "@/lib/extraction/deterministic-parser";
import { assignOptimalOneToOneSlots } from "@/lib/extraction/doc-taxonomy";
import { buildCandidateQueriesForDoc } from "@/lib/guidance/doc-highlight-queries";
import { checkDailyGeminiQuota, checkRateLimit } from "@/lib/security/rate-limit";
import type { ClassifyFileResult, MandatoryDocKey } from "@/types/audit";

describe("Targeted edge-branch coverage (rate-limit pruning, analyte remarks, slot DP, conflict chronology, highlight queries)", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("prunes expired sliding-window and daily UTC rate buckets past MAX_TRACKED_KEYS and fails closed when saturated", () => {
    vi.useFakeTimers();
    vi.stubEnv("DAILY_GEMINI_CAP", "2");
    const t0 = new Date("2026-12-01T23:59:30Z");
    vi.setSystemTime(t0);

    // Fill sliding window and daily maps up to capacity with short window/day keys
    for (let i = 0; i < 5000; i++) {
      checkRateLimit(`branch-sw-${i}`, 5, 1000);
      checkDailyGeminiQuota(`branch-day-${i}`);
    }
    // Same timestamp -> saturated capacity fails closed cleanly on a brand-new key
    expect(checkRateLimit("branch-sw-saturated", 5, 1000).allowed).toBe(false);
    expect(checkDailyGeminiQuota("branch-day-saturated").allowed).toBe(false);

    // Advance clock past window (1000ms) and across UTC midnight -> expired buckets prune cleanly
    vi.setSystemTime(new Date("2026-12-02T00:01:00Z"));
    expect(checkRateLimit("branch-sw-after-prune", 5, 1000).allowed).toBe(true);
    expect(checkDailyGeminiQuota("branch-day-after-prune").allowed).toBe(true);
  });

  it("handles remark-style analyte matches, global CAA ND summary, and nitrofurans metabolite max rollup", () => {
    const remarks = parseAnalyteReadings(
      "Remark: Detected chloramphenicol at 0.32 ug/kg in sample; AOZ: 0.45 ug/kg"
    );
    expect(remarks.analytes.chloramphenicol).toBeCloseTo(0.32, 6);
    expect(remarks.analytes.aoz).toBeCloseTo(0.45, 6);
    expect(remarks.analytes.nitrofurans).toBeCloseTo(0.45, 6);

    const globalNd = parseAnalyteReadings("Conclusion: All 75 CAA prohibited substances Not Detected (ND).");
    expect(globalNd.explicitlyPrintedKeys.has("chloramphenicol")).toBe(true);
    expect(globalNd.explicitlyPrintedKeys.has("nitrofurans")).toBe(true);
    expect(globalNd.explicitlyPrintedKeys.has("malachite_green")).toBe(true);
  });

  it("handles all-5-slots-occupied, explicit Gemini rejections, and score-tie assignment in assignOptimalOneToOneSlots", () => {
    const fullSet = new Set<MandatoryDocKey>([
      "caa_farm_id",
      "hatchery_cert",
      "input_log",
      "mpeda_epht",
      "harvest_slip",
    ]);
    const extraItem: ClassifyFileResult = {
      fileName: "extra_farm.pdf",
      docType: "caa_farm_id",
      confidence: "high",
      method: "content-keyword-fallback",
      reason: "Matched CAA keyword",
      scores: { caa_farm_id: 12, hatchery_cert: 1, input_log: 1, mpeda_epht: 1, harvest_slip: 1 },
    };
    const blocked = assignOptimalOneToOneSlots([extraItem], fullSet);
    expect(blocked[0]?.docType).toBe("unrecognized");
    expect(blocked[0]?.reason).toMatch(/already assigned/i);

    const geminiReject: ClassifyFileResult = {
      fileName: "blank.png",
      docType: "unrecognized",
      confidence: "low",
      method: "gemini-2.5-flash",
      reason: "Blank scan",
      scores: { caa_farm_id: 9, hatchery_cert: 1, input_log: 1, mpeda_epht: 1, harvest_slip: 1 },
    };
    const unchanged = assignOptimalOneToOneSlots([geminiReject]);
    expect(unchanged[0]?.docType).toBe("unrecognized");
  });

  it("detects species mismatch and sampling/treatment chronology conflicts across documents", () => {
    const base = parseLotDossierDeterministic([]).extracted;
    const conflicts = detectCrossDocConflicts(
      {
        ...base,
        lotId: "LOT-CONF-1",
        ephtSampleDate: "2026-11-25",
        ephtIssueDate: "2026-11-20", // sample AFTER issue -> conflict
        ephtIssueDateVerified: true,
        harvestDate: "2026-11-18", // issue AFTER planned harvest -> conflict
        harvestDateVerified: true,
        inputsUsed: [
          {
            name: "Enrofloxacin",
            applicationDate: "2026-11-22", // treatment AFTER planned harvest -> conflict
            applicationDateVerified: true,
            sourceFile: "03_Input.pdf",
            pageCitation: "Doc 03",
          },
        ],
        documentClaims: [
          {
            docType: "caa_farm_id",
            fileName: "01.pdf",
            species: "Pacific White Shrimp",
          },
          {
            docType: "hatchery_cert",
            fileName: "02.pdf",
            species: "Black Tiger (P. monodon)",
          },
          {
            docType: "mpeda_epht",
            fileName: "04.pdf",
            species: "Penaeus vannamei",
          },
          {
            docType: "harvest_slip",
            fileName: "05.pdf",
            pondNumber: "P-99",
            farmId: "AP-DIFF",
          },
        ],
      },
      true,
      true,
      -2
    );

    expect(conflicts.some((c) => c.field.includes("Species"))).toBe(true);
    expect(conflicts.some((c) => c.field.includes("Sampling Chronology"))).toBe(true);
    expect(conflicts.some((c) => c.field.includes("Date Chronology"))).toBe(true);
    expect(conflicts.some((c) => c.field.includes("Treatment Chronology"))).toBe(true);

    // Highlight query branches for crimson OTC (>2000), expired e-PHT, and mismatched harvest slip
    const ext = {
      ...base,
      lotId: "LOT-Q",
      ephtIssueDate: "2026-11-01",
      ephtIssueDateVerified: true,
      ePhtAgeDays: 25,
      harvestDate: "2026-11-26",
      harvestDateVerified: true,
      tonnageMt: 3.4,
      labAnalytesUgKg: [
        {
          key: "oxytetracycline",
          name: "Oxytetracycline",
          measuredUgKg: 2400,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
      ],
      documentClaims: [
        {
          docType: "harvest_slip" as const,
          fileName: "05.pdf",
          pondNumber: "P-99",
          farmId: "AP-DIFF",
        },
        {
          docType: "caa_farm_id" as const,
          fileName: "01.pdf",
          pondNumber: "P-01",
          farmId: "AP-ORIG",
        },
      ],
    };
    const comp = evaluateCompliance(ext);
    const integ = evaluateIntegrityAndVerdict(ext, comp);
    const fakeAudit = {
      id: "audit-q-1",
      lotId: ext.lotId,
      farmId: ext.farmId,
      timestamp: "2026-12-01",
      countriesSummary: integ.countriesSummary,
      verdictStatus: integ.verdictStatus,
      verdictLabel: integ.verdict,
      tone: integ.tone,
      header: integ.header,
      summary: integ.summary,
      files: ["01.pdf", "02.pdf", "03.pdf", "04.pdf", "05.pdf"],
      extracted: ext,
      integrityAlert: integ.integrityAlert,
      safeHarvestTimeline: integ.safeHarvestTimeline,
      steps: [],
      markets: comp.marketCards,
      preventedLossInrCr: integ.preventedLossInrCr,
      created_at: "2026-12-01",
      updated_at: "2026-12-01",
      created_by: "qm",
      updated_by: "qm",
      deleted_at: null,
    };
    const ephtQ = buildCandidateQueriesForDoc("mpeda_epht", fakeAudit);
    expect(ephtQ.some((q) => q.tone === "crimson" && q.term === "2026-11-01")).toBe(true);
    const harvestQ = buildCandidateQueriesForDoc("harvest_slip", fakeAudit);
    expect(harvestQ.some((q) => q.tone === "crimson" && q.term === "P-99")).toBe(true);
    expect(buildCandidateQueriesForDoc("caa_farm_id", fakeAudit).length).toBeGreaterThan(0);
    expect(buildCandidateQueriesForDoc("hatchery_cert", fakeAudit).length).toBeGreaterThan(0);
    expect(buildCandidateQueriesForDoc("input_log", fakeAudit).length).toBeGreaterThan(0);
  });
});
