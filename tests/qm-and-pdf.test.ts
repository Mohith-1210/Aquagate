import { describe, expect, it } from "vitest";
import { evaluateCompliance } from "@/lib/compliance/compliance-engine";
import {
  buildCandidateQueriesForDoc,
  formatMarketOutcomesLine,
  getAnalyteReadings,
} from "@/lib/guidance/doc-highlight-queries";
import { buildDocReasoningRows } from "@/lib/guidance/doc-reasoning-rows";
import { evaluateIntegrityAndVerdict } from "@/lib/compliance/integrity-engine";
import { buildQualityManagerBrief, formatDateHuman, formatTonnageMt } from "@/lib/guidance/qm-guidance";
import { buildAuditPdfDocument } from "@/lib/report/report-pdf";
import { sanitizePdfFilename, sanitizePdfText } from "@/lib/report/report-pdf-helpers";
import type { AuditRunResult, ExtractedLotData } from "@/types/audit";

function makeAuditRun(overrides: Partial<ExtractedLotData> = {}, customFiles?: string[]): AuditRunResult {
  const extracted: ExtractedLotData = {
    lotId: "LOT-IN-2026-PDF",
    farmId: "MPEDA-AP-NLR-09214",
    pondNumber: "P-04",
    species: "Litopenaeus vannamei",
    gpsCoordinates: "14.44 N, 80.15 E",
    hatchery: "BlueWave SPF",
    stockingDate: "2026-08-10",
    inputsUsed: [],
    inputsAndDates: ["Probiotics only"],
    labAnalytesUgKg: [
      {
        key: "chloramphenicol",
        name: "Chloramphenicol",
        measuredUgKg: 0,
        explicitlyPrinted: true,
        pageCitation: "Doc 04",
      },
      { key: "aoz", name: "Nitrofurans", measuredUgKg: 0, explicitlyPrinted: true, pageCitation: "Doc 04" },
      {
        key: "malachite_green",
        name: "Malachite Green",
        measuredUgKg: 0,
        explicitlyPrinted: true,
        pageCitation: "Doc 04",
      },
      {
        key: "oxytetracycline",
        name: "Oxytetracycline",
        measuredUgKg: 0,
        explicitlyPrinted: true,
        pageCitation: "Doc 04",
      },
    ],
    ephtIssueDate: "2026-11-22",
    ephtIssueDateVerified: true,
    ePhtAgeDays: 8,
    samplingLeadDays: 8,
    harvestDate: "2026-11-30",
    harvestDateVerified: true,
    tonnageMt: 4.857,
    tonnageVerified: true,
    labDataExtracted: true,
    documentClaims: [],
    pageCitations: ["Doc 04"],
    extractionSource: "deterministic-parser",
    ...overrides,
  };
  const comp = evaluateCompliance(extracted);
  const integrity = evaluateIntegrityAndVerdict(extracted, comp);
  return {
    id: "audit-qm-test-001",
    created_at: "2026-11-25T10:00:00Z",
    updated_at: "2026-11-25T10:00:00Z",
    created_by: "quality-manager",
    updated_by: "quality-manager",
    deleted_at: null,
    lotId: extracted.lotId,
    farmId: extracted.farmId,
    timestamp: "25 Nov 2026 · 15:30 IST",
    countriesSummary: integrity.countriesSummary,
    verdictStatus: integrity.verdictStatus,
    verdictLabel: integrity.verdict,
    tone: integrity.tone,
    header: integrity.header,
    summary: integrity.summary,
    files: customFiles ?? ["01_CAA.pdf", "02_Hatchery.pdf", "03_Input.pdf", "04_ePHT.pdf", "05_Harvest.pdf"],
    extracted,
    integrityAlert: integrity.integrityAlert,
    safeHarvestTimeline: integrity.safeHarvestTimeline,
    steps: [],
    markets: comp.marketCards,
    preventedLossInrCr: integrity.preventedLossInrCr,
    sha256Seal: "abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
  };
}

describe("Quality Manager guidance, PDF certificate generation & highlight queries", () => {
  it("formats dates and tonnage without fabrication or crash on invalid months", () => {
    expect(formatDateHuman("2026-11-24")).toBe("24 Nov 2026");
    expect(formatDateHuman("2026-00-04")).toBe("2026-00-04");
    expect(formatTonnageMt(4.857, true)).toBe("4.857 MT");
    expect(formatTonnageMt(0, false)).toBe("Unverified");
  });

  it("produces clear Quality Manager briefs across CLEARED, SPLIT, BLOCKED, DELAY, and HOLD verdicts", () => {
    const cleanAudit = makeAuditRun();
    expect(buildQualityManagerBrief(cleanAudit).destination.caseType).toBe("cleared_all");

    const splitAudit = makeAuditRun({
      labAnalytesUgKg: [
        {
          key: "chloramphenicol",
          name: "Chloramphenicol",
          measuredUgKg: 0,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
        { key: "aoz", name: "Nitrofurans", measuredUgKg: 0, explicitlyPrinted: true, pageCitation: "Doc 04" },
        {
          key: "malachite_green",
          name: "Malachite Green",
          measuredUgKg: 0,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
        {
          key: "oxytetracycline",
          name: "Oxytetracycline",
          measuredUgKg: 140,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
      ],
    });
    const splitBrief = buildQualityManagerBrief(splitAudit);
    expect(splitBrief.destination.caseType).toBe("partial_split");
    expect(splitBrief.destination.eligibleMarketsLabel).toContain("USA");
    expect(splitBrief.destination.blockedMarketsLabel).toContain("EU");

    const blockedAudit = makeAuditRun({
      labAnalytesUgKg: [
        {
          key: "chloramphenicol",
          name: "Chloramphenicol",
          measuredUgKg: 0.4,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
        { key: "aoz", name: "Nitrofurans", measuredUgKg: 0, explicitlyPrinted: true, pageCitation: "Doc 04" },
        {
          key: "malachite_green",
          name: "Malachite Green",
          measuredUgKg: 0.25,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
        {
          key: "oxytetracycline",
          name: "Oxytetracycline",
          measuredUgKg: 0,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
      ],
    });
    const blockedBrief = buildQualityManagerBrief(blockedAudit);
    expect(blockedBrief.destination.caseType).toBe("blocked_permanent");
    expect(blockedBrief.findings.some((f) => f.detail.includes("Chloramphenicol"))).toBe(true);

    const delayAudit = makeAuditRun({
      ephtIssueDate: "2026-11-24",
      harvestDate: "2026-11-30",
      ePhtAgeDays: 6,
      inputsUsed: [
        {
          name: "Oxytetracycline",
          applicationDate: "2026-11-18",
          applicationDateVerified: true,
          withdrawalDays: 21,
          withdrawalDaysVerified: true,
          sourceFile: "03.pdf",
          pageCitation: "p.1",
        },
      ],
    });
    const delayBrief = buildQualityManagerBrief(delayAudit);
    expect(delayBrief.findings.some((f) => f.title.includes("Withdrawal Window"))).toBe(true);

    const holdAudit = makeAuditRun({
      ePhtAgeDays: 24,
      ephtIssueDate: "2026-11-06",
      harvestDate: "2026-11-30",
    });
    expect(buildQualityManagerBrief(holdAudit).findings.some((f) => f.title.includes("Expired"))).toBe(true);
  });

  it("synthesizes DocReasoningRows & candidate queries across all 5 slots and analyte states", () => {
    const amozAudit = makeAuditRun({
      labAnalytesUgKg: [
        {
          key: "chloramphenicol",
          name: "Chloramphenicol",
          measuredUgKg: 0,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
        {
          key: "amoz",
          name: "AMOZ (Nitrofuran)",
          measuredUgKg: 0.35,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
        {
          key: "malachite_green",
          name: "Malachite Green",
          measuredUgKg: 0,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
        {
          key: "oxytetracycline",
          name: "Oxytetracycline",
          measuredUgKg: 0,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
      ],
    });
    expect(getAnalyteReadings(amozAudit).nitroToken).toBe("AMOZ");
    expect(buildDocReasoningRows([], amozAudit)[3]?.statusTone).toBe("crimson");
    for (const slot of ["caa_farm_id", "hatchery_cert", "input_log", "mpeda_epht", "harvest_slip"] as const) {
      expect(buildCandidateQueriesForDoc(slot, amozAudit).length).toBeGreaterThan(0);
    }

    const mgAudit = makeAuditRun({
      labAnalytesUgKg: [
        {
          key: "chloramphenicol",
          name: "Chloramphenicol",
          measuredUgKg: 0,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
        { key: "aoz", name: "Nitrofurans", measuredUgKg: 0, explicitlyPrinted: true, pageCitation: "Doc 04" },
        {
          key: "malachite_green",
          name: "Malachite Green",
          measuredUgKg: 0.8,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
        {
          key: "oxytetracycline",
          name: "Oxytetracycline",
          measuredUgKg: 0,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
      ],
    });
    expect(buildDocReasoningRows([], mgAudit)[3]?.extracted).toContain("Malachite Green");

    const otcAudit = makeAuditRun({
      labAnalytesUgKg: [
        {
          key: "chloramphenicol",
          name: "Chloramphenicol",
          measuredUgKg: 0,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
        { key: "aoz", name: "Nitrofurans", measuredUgKg: 0, explicitlyPrinted: true, pageCitation: "Doc 04" },
        {
          key: "malachite_green",
          name: "Malachite Green",
          measuredUgKg: 0,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
        {
          key: "oxytetracycline",
          name: "Oxytetracycline",
          measuredUgKg: 250,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
      ],
    });
    expect(buildDocReasoningRows([], otcAudit)[3]?.statusTone).toBe("ochre");

    const nullRows = buildDocReasoningRows([], null);
    expect(nullRows).toHaveLength(5);

    const enroAudit = makeAuditRun({
      labAnalytesUgKg: [
        {
          key: "chloramphenicol",
          name: "Chloramphenicol",
          measuredUgKg: 0,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
        { key: "aoz", name: "Nitrofurans", measuredUgKg: 0, explicitlyPrinted: true, pageCitation: "Doc 04" },
        {
          key: "malachite_green",
          name: "Malachite Green",
          measuredUgKg: 0,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
        {
          key: "oxytetracycline",
          name: "Oxytetracycline",
          measuredUgKg: 0,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
        {
          key: "enrofloxacin",
          name: "Enrofloxacin",
          measuredUgKg: 4.2,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
      ],
    });
    expect(buildDocReasoningRows([], enroAudit)[3]?.statusTone).toBe("crimson");

    const expiredAudit = makeAuditRun({
      ePhtAgeDays: 25,
      ephtIssueDate: "2026-11-05",
      harvestDate: "2026-11-30",
    });
    expect(buildDocReasoningRows([], expiredAudit)[3]?.statusTone).toBe("crimson");

    const missingPanelAudit = makeAuditRun({ labAnalytesUgKg: [] });
    expect(buildDocReasoningRows([], missingPanelAudit)[3]?.statusTone).toBe("crimson");
  });

  it("builds valid PDF certificate bytes with Human QA Sign-Off Attestation and safe sanitization", async () => {
    expect(sanitizePdfText("₹ 1.42 Cr ≤ 0.15 → PASS")).toContain("INR 1.42 Cr <= 0.15 -> PASS");
    expect(sanitizePdfFilename('file "test"\\1.pdf')).toBe('file\\u0020\\"test\\"\\\\1.pdf');

    const audit = makeAuditRun(
      {},
      Array.from({ length: 18 }, (_, i) => `Document_File_${i + 1}_VeryLongName.pdf`)
    );
    const pdf = await buildAuditPdfDocument(audit, {
      reviewerName: "Dr. R. Nair (MPEDA-QM)",
      attested: true,
      attestedAt: "2026-11-25",
    });
    const bytes = Buffer.from(pdf.output("arraybuffer"));
    expect(bytes.subarray(0, 5).toString("utf8")).toBe("%PDF-");
    expect(pdf.getNumberOfPages()).toBeGreaterThanOrEqual(1);

    expect(formatMarketOutcomesLine(null)).toContain("Comparing against USA");

    // Verify paginated multi-page PDF banner & legacy provenance branch without clipping
    const longAudit = makeAuditRun(
      {
        ephtIssueDateVerified: undefined,
        harvestDateVerified: undefined,
        ephtIssueDate: "2026-11-22",
        labAnalytesUgKg: [],
      },
      Array.from({ length: 42 }, (_, i) => `Document_File_${i + 1}_VeryLongTraceabilityName.pdf`)
    );
    longAudit.summary =
      "Extended compliance audit dossier observation spanning multiple wrapped lines across page breaks. ".repeat(
        90
      );
    longAudit.tone = "ochre";
    const multiPagePdf = await buildAuditPdfDocument(longAudit);
    expect(multiPagePdf.getNumberOfPages()).toBeGreaterThanOrEqual(2);

    // Exercise HOLD & DELAY HARVEST QM brief destinations, findings & chronology conflicts
    const holdNoHarvestBrief = buildQualityManagerBrief(
      makeAuditRun({
        harvestDate: "",
        harvestDateVerified: false,
        inputsUsed: [
          {
            name: "Oxytetracycline",
            applicationDate: "2026-11-20",
            dosage: "2 g/kg feed",
            withdrawalDays: undefined,
            withdrawalDaysVerified: false,
            sourceFile: "03_Input.pdf",
            pageCitation: "Doc 03",
          },
        ],
      })
    );
    expect(holdNoHarvestBrief.destination.caseType).toBe("hold_recertify");
    expect(holdNoHarvestBrief.findings.length).toBeGreaterThan(0);

    const postWdHoldBrief = buildQualityManagerBrief(
      makeAuditRun({
        harvestDate: "2026-12-05",
        harvestDateVerified: true,
        ephtSampleDate: "2026-11-20",
        ephtIssueDate: "2026-11-22",
        ePhtAgeDays: 13,
        inputsUsed: [
          {
            name: "Oxytetracycline",
            applicationDate: "2026-11-18",
            dosage: "2 g/kg",
            withdrawalDays: 14,
            withdrawalDaysVerified: true,
            sourceFile: "03_Input.pdf",
            pageCitation: "Doc 03",
          },
        ],
      })
    );
    expect(postWdHoldBrief.destination.caseType).toBe("hold_recertify");

    const delayHarvestBrief = buildQualityManagerBrief(
      makeAuditRun({
        harvestDate: "2026-12-01",
        harvestDateVerified: true,
        ephtIssueDate: "2026-11-26",
        ephtSampleDate: "2026-11-25",
        ePhtAgeDays: 5,
        labAnalytesUgKg: [
          {
            key: "chloramphenicol",
            name: "Chloramphenicol",
            measuredUgKg: 0,
            explicitlyPrinted: true,
            pageCitation: "Doc 04",
          },
          {
            key: "aoz",
            name: "Nitrofurans",
            measuredUgKg: 0,
            explicitlyPrinted: true,
            pageCitation: "Doc 04",
          },
          {
            key: "malachite_green",
            name: "Malachite Green",
            measuredUgKg: 0,
            explicitlyPrinted: true,
            pageCitation: "Doc 04",
          },
          {
            key: "oxytetracycline",
            name: "Oxytetracycline",
            measuredUgKg: 145,
            explicitlyPrinted: true,
            pageCitation: "Doc 04",
          },
        ],
        inputsUsed: [
          {
            name: "Oxytetracycline",
            applicationDate: "2026-11-22",
            dosage: "2 g/kg",
            withdrawalDays: 14,
            withdrawalDaysVerified: true,
            sourceFile: "03_Input.pdf",
            pageCitation: "Doc 03",
          },
        ],
      })
    );
    expect(delayHarvestBrief.destination.caseType).toBe("partial_split");
    expect(delayHarvestBrief.nextSteps.length).toBeGreaterThan(0);

    const blockedCapBrief = buildQualityManagerBrief(
      makeAuditRun({
        labAnalytesUgKg: [
          {
            key: "chloramphenicol",
            name: "Chloramphenicol",
            measuredUgKg: 0.25,
            explicitlyPrinted: true,
            pageCitation: "Doc 04",
          },
          {
            key: "aoz",
            name: "Nitrofurans",
            measuredUgKg: 0,
            explicitlyPrinted: true,
            pageCitation: "Doc 04",
          },
          {
            key: "malachite_green",
            name: "Malachite Green",
            measuredUgKg: 0,
            explicitlyPrinted: true,
            pageCitation: "Doc 04",
          },
          {
            key: "oxytetracycline",
            name: "Oxytetracycline",
            measuredUgKg: 0,
            explicitlyPrinted: true,
            pageCitation: "Doc 04",
          },
        ],
      })
    );
    expect(blockedCapBrief.destination.caseType).toBe("blocked_permanent");
    const blockedAudit = makeAuditRun({
      labAnalytesUgKg: [
        {
          key: "chloramphenicol",
          name: "Chloramphenicol",
          measuredUgKg: 0.25,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
        { key: "aoz", name: "Nitrofurans", measuredUgKg: 0, explicitlyPrinted: true, pageCitation: "Doc 04" },
        {
          key: "malachite_green",
          name: "Malachite Green",
          measuredUgKg: 0,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
        {
          key: "oxytetracycline",
          name: "Oxytetracycline",
          measuredUgKg: 0,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
      ],
    });
    const blockedPdf = await buildAuditPdfDocument(blockedAudit);
    expect(blockedPdf.getNumberOfPages()).toBeGreaterThanOrEqual(1);
  });
});
