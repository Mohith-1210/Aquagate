import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { parseAnalyteReadings } from "@/lib/extraction/analyte-parser";
import { normalizeDateToIso, addDaysIso } from "@/lib/extraction/date-utils";
import { buildQualityManagerBrief } from "@/lib/guidance/qm-guidance";
import {
  buildDossierCacheKey,
  getCachedExtractionOutcome,
  setCachedExtractionOutcome,
} from "@/lib/extraction/extraction-cache";
import { extractDocumentTextTier1 } from "@/lib/extraction/pdf-text-tier1";
import type { GeminiParsedResponse } from "@/lib/extraction/gemini-ocr-client";
import {
  hydrateInputsAndClaimsFromServer,
  reconcileLabAnalytesFromGemini,
} from "@/lib/extraction/pdf-dossier-reconciler";
import type { ExtractedDocBufferEntry, Tier1ExtractedDoc } from "@/lib/extraction/pdf-text-tier1";
import {
  validateDeterministicLabPreflight,
  validateSingleEphtEntry,
  validateTier1DocBudgets,
} from "@/lib/extraction/tier1-budget-sanitizer";
import { enforceDailyAiQuota, readAndValidateUploads } from "@/lib/security/api-guards";
import { validateUploadedFile } from "@/lib/security/security";
import { buildBaselineExtractedLot } from "./fixtures/audit-fixtures";
import { buildPdfBufferFromLines } from "./fixtures/pdf-dossier-fixtures";

describe("M2 Targeted Branch Coverage Hardening", () => {
  it("covers date-utils invalid calendar dates, out-of-range years, and invalid addDaysIso fallback", () => {
    expect(normalizeDateToIso(null)).toBeUndefined();
    expect(normalizeDateToIso("2026-02-30")).toBeUndefined();
    expect(normalizeDateToIso("31-04-2026")).toBeUndefined();
    expect(normalizeDateToIso("15 Xyz 2026")).toBeUndefined();
    expect(normalizeDateToIso("not a date")).toBeUndefined();
    const fallbackNextDay = addDaysIso("invalid-iso", 1);
    expect(fallbackNextDay).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("covers api-guards metadata pre-check rejection and daily AI quota 429 enforcement", async () => {
    const req = new NextRequest("http://localhost:3000/api/audit", {
      method: "POST",
      headers: { origin: "http://localhost:3000" },
    });

    const badExt = new File([Buffer.from("plain")], "payload.exe", { type: "application/pdf" });
    const badRes = await readAndValidateUploads({
      uploadedFiles: [badExt],
      request: req,
      route: "/api/audit",
      requestId: "req-cov-1",
    });
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) expect(badRes.response.status).toBe(400);

    // Trigger daily Gemini AI quota block cleanly via DAILY_GEMINI_CAP
    const prevCap = process.env.DAILY_GEMINI_CAP;
    process.env.DAILY_GEMINI_CAP = "2";
    try {
      let hitQuotaBlock = false;
      for (let i = 0; i < 5; i++) {
        const blocked = enforceDailyAiQuota({
          request: req,
          route: "/api/audit",
          requestId: `req-q-${i}`,
          clientIp: "198.51.100.249",
          apiKey: "synthetic-test-key-value",
          quotaExceededMessage: "Daily AI limit hit.",
        });
        if (blocked) {
          expect(blocked.status).toBe(429);
          expect(blocked.headers.get("Retry-After")).toBeTruthy();
          hitQuotaBlock = true;
          break;
        }
      }
      expect(hitQuotaBlock).toBe(true);
    } finally {
      if (prevCap === undefined) delete process.env.DAILY_GEMINI_CAP;
      else process.env.DAILY_GEMINI_CAP = prevCap;
    }
  });

  it("covers extraction-cache key overwrite and provenance docName rebinding", () => {
    const buf = buildPdfBufferFromLines(["Chloramphenicol: Not Detected", "Oxytetracycline: Not Detected"]);
    const f1 = new File([new Uint8Array(buf)], "04_First.pdf", { type: "application/pdf" });
    const entries: ExtractedDocBufferEntry[] = [
      { file: f1, buffer: buf, mimeType: "application/pdf", docType: "mpeda_epht" },
    ];
    const cacheKey = buildDossierCacheKey(entries, false);
    const baseLot = buildBaselineExtractedLot();
    const firstEntry = entries[0];
    expect(firstEntry).toBeDefined();
    if (!firstEntry) return;
    const outcome = {
      ok: true as const,
      extracted: baseLot,
      tier1Docs: [
        { ...firstEntry, extractedText: "Chloramphenicol: ND", totalPages: 1, isDigitalText: true },
      ],
      analytesMap: parseAnalyteReadings("").analytes,
      provenance: [
        {
          fieldKey: "doc04.chloramphenicol.valueUgKg",
          label: "Chloramphenicol residue",
          docSlot: 4 as const,
          docName: "04_First.pdf",
          value: "0 ug/kg",
          rawSnippet: "Chloramphenicol: ND",
          page: 1,
          source: "text-layer" as const,
          agreement: "SINGLE_SOURCE" as const,
          decidesVerdict: true,
        },
      ],
    };

    setCachedExtractionOutcome(cacheKey, outcome);
    setCachedExtractionOutcome(cacheKey, outcome);

    const renamedFile = new File([new Uint8Array(buf)], "04_Renamed.pdf", { type: "application/pdf" });
    const hit = getCachedExtractionOutcome(cacheKey, [
      { file: renamedFile, buffer: buf, mimeType: "application/pdf", docType: "mpeda_epht" },
    ]);
    expect(hit?.provenance?.[0]?.docName).toBe("04_Renamed.pdf");
  });

  it("covers reconciler path matching, unreadable Gemini status, and input log filename fallback", () => {
    const tier1Docs: Tier1ExtractedDoc[] = [
      {
        file: new File([Buffer.from("%PDF-1.4\n%%EOF")], "folder/03_Inputs_A.pdf", {
          type: "application/pdf",
        }),
        buffer: Buffer.from("%PDF-1.4\n%%EOF"),
        mimeType: "application/pdf",
        docType: "input_log",
        extractedText: "Probiotic only",
        totalPages: 1,
        isDigitalText: true,
      },
      {
        file: new File([Buffer.from("%PDF-1.4\n%%EOF")], "folder/03_Inputs_B.pdf", {
          type: "application/pdf",
        }),
        buffer: Buffer.from("%PDF-1.4\n%%EOF"),
        mimeType: "application/pdf",
        docType: "input_log",
        extractedText: "Feed log",
        totalPages: 1,
        isDigitalText: true,
      },
      {
        file: new File([Buffer.from("%PDF-1.4\n%%EOF")], "reports/04_ePHT.pdf", { type: "application/pdf" }),
        buffer: Buffer.from("%PDF-1.4\n%%EOF"),
        mimeType: "application/pdf",
        docType: "mpeda_epht",
        extractedText: "Chloramphenicol: Not Detected",
        totalPages: 1,
        isDigitalText: true,
      },
    ];

    const geminiResp: GeminiParsedResponse = {
      inputsUsed: [
        { name: "Probiotic A", applicationDate: "2026-10-10", sourceFile: "folder/03_Inputs_B.pdf" },
        { name: "Mineral B", applicationDate: "2026-10-12" },
      ],
      labAnalytesUgKg: [
        {
          key: "chloramphenicol",
          name: "Chloramphenicol",
          measuredUgKg: null,
          readingStatus: "unreadable",
          sourceFile: "04_ePHT.pdf",
        },
        {
          key: "oxytetracycline",
          name: "Oxytetracycline",
          measuredUgKg: 42,
          readingStatus: "numeric",
          sourceFile: "04_ePHT.pdf",
        },
      ],
    };

    hydrateInputsAndClaimsFromServer(geminiResp, tier1Docs);
    expect(geminiResp.inputsUsed?.[0]?.sourceFile).toBe("folder/03_Inputs_B.pdf");
    expect(geminiResp.inputsUsed?.[1]?.sourceFile).toBe("folder/03_Inputs_A.pdf");

    const recScanned = reconcileLabAnalytesFromGemini({
      labCandidateSource: geminiResp,
      detAnalytesMap: parseAnalyteReadings("").analytes,
      doc04: tier1Docs[2],
      doc04Id: "doc-3",
      doc04Name: "reports/04_ePHT.pdf",
      doc04Flat: "Chloramphenicol: Not Detected | Oxytetracycline: 42 ug/kg",
      doc04IsScanned: true,
      nonDoc04Names: new Set(["folder/03_inputs_a.pdf", "folder/03_inputs_b.pdf"]),
      detGlobalNdSummary: false,
    });
    expect(recScanned.mergedAnalytesMap.oxytetracycline).toBe(42);
    expect(recScanned.mergedAnalytesMap.chloramphenicol).toBe(0);

    const recDigital = reconcileLabAnalytesFromGemini({
      labCandidateSource: geminiResp,
      detAnalytesMap: parseAnalyteReadings("Oxytetracycline: 42 ug/kg").analytes,
      doc04: tier1Docs[2],
      doc04Id: "doc-3",
      doc04Name: "reports/04_ePHT.pdf",
      doc04Flat: "Chloramphenicol: Not Detected | Oxytetracycline: 42 ug/kg",
      doc04IsScanned: false,
      nonDoc04Names: new Set(["folder/03_inputs_a.pdf", "folder/03_inputs_b.pdf"]),
      detGlobalNdSummary: false,
    });
    expect(recDigital.mergedAnalytesMap.oxytetracycline).toBe(42);
  });

  it("covers tier1-budget-sanitizer duplicate e-PHT, parseFailed, and scanned unconfigured paths", () => {
    const f = new File([Buffer.from("%PDF-1.4\n%%EOF")], "04_A.pdf", { type: "application/pdf" });
    const f2 = new File([Buffer.from("%PDF-1.4\n%%EOF")], "04_B.pdf", { type: "application/pdf" });
    const ephtDup = validateSingleEphtEntry([
      { docType: "mpeda_epht", file: f, buffer: Buffer.from("a"), mimeType: "application/pdf" },
      { docType: "mpeda_epht", file: f2, buffer: Buffer.from("b"), mimeType: "application/pdf" },
    ]);
    expect(ephtDup?.status).toBe(422);

    const parseFail = validateTier1DocBudgets([
      {
        docType: "mpeda_epht",
        file: f,
        buffer: Buffer.from("a"),
        mimeType: "application/pdf",
        extractedText: "",
        totalPages: 0,
        isDigitalText: false,
        parseFailed: true,
      },
    ]);
    expect(parseFail?.status).toBe(422);

    const scannedNoKey = validateDeterministicLabPreflight({
      det: {
        extracted: buildBaselineExtractedLot(),
        analytesMap: parseAnalyteReadings("").analytes,
        labDataExtracted: false,
        hasExplicitIssueDate: true,
        hasExplicitHarvestDate: true,
        doc04FileName: "04_A.pdf",
        ambiguousReadings: [],
      },
      doc04: {
        docType: "mpeda_epht",
        file: f,
        buffer: Buffer.from("a"),
        mimeType: "application/pdf",
        extractedText: "",
        totalPages: 1,
        isDigitalText: false,
      },
      doc04Name: "04_A.pdf",
      apiKey: "",
    });
    expect(scannedNoKey?.status).toBe(422);
  });

  it("covers security.ts upload validation edge branches (empty, >10MB, bad magic bytes, valid PNG)", () => {
    const emptyPdf = new File([Buffer.alloc(0)], "empty.pdf", { type: "application/pdf" });
    expect(validateUploadedFile(emptyPdf, Buffer.alloc(0)).ok).toBe(false);

    const tooBigBuf = Buffer.alloc(10 * 1024 * 1024 + 8, 0x25);
    const bigPdf = new File([tooBigBuf], "huge.pdf", { type: "application/pdf" });
    expect(validateUploadedFile(bigPdf, tooBigBuf).status).toBe(413);

    const badMagic = Buffer.from("NOT_A_PDF_OR_IMAGE");
    const spoofed = new File([badMagic], "fake.pdf", { type: "application/pdf" });
    expect(validateUploadedFile(spoofed, badMagic).status).toBe(400);

    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
    const wrongExtPng = new File([pngHeader], "scan.pdf", { type: "application/pdf" });
    const wrongRes = validateUploadedFile(wrongExtPng, pngHeader);
    expect(wrongRes.ok).toBe(false);
    if (!wrongRes.ok) expect(wrongRes.status).toBe(400);

    const validPng = new File([pngHeader], "scan.png", { type: "image/png" });
    expect(validateUploadedFile(validPng, pngHeader).ok).toBe(true);
  });

  it("covers tier-1 empty/text/oversized paths, split-kerning PDF items, and QM HOLD brief branches", async () => {
    const emptyRes = await extractDocumentTextTier1(Buffer.alloc(0), "application/pdf");
    expect(emptyRes.isDigitalText).toBe(false);

    const plainRes = await extractDocumentTextTier1(
      Buffer.from("MPEDA Farm ID MPEDA-AP-01 clean digital log\nOxytetracycline ND"),
      "text/plain"
    );
    expect(plainRes.isDigitalText).toBe(true);

    const unknownBin = await extractDocumentTextTier1(
      Buffer.from("RANDOM_BINARY_DATA"),
      "application/octet-stream"
    );
    expect(unknownBin.text).toBe("");

    // Split kerning chunks on one PDF baseline should join cleanly without inserting spaces
    const kernStream =
      "BT /F1 11 Tf 45 760 Td (Chlor) Tj ET\nBT /F1 11 Tf 71 760 Td (amphenicol: 0.22 ug/kg) Tj ET";
    const kernPdf = Buffer.from(
      [
        "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
        "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
        `5 0 obj\n<< /Length ${Buffer.byteLength(kernStream, "utf8")} >>\nstream\n${kernStream}\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF`,
      ].join(""),
      "utf8"
    );
    const kernRes = await extractDocumentTextTier1(kernPdf, "application/pdf");
    expect(kernRes.text).toContain("Chloramphenicol: 0.22 ug/kg");

    const baseLot = buildBaselineExtractedLot({
      ephtIssueDateVerified: false,
      ephtIssueDate: "",
      harvestDateVerified: false,
      harvestDate: "",
      tonnageVerified: false,
      ePhtAgeDays: 25,
    });
    const holdBrief = buildQualityManagerBrief({
      id: "QM-HOLD-1",
      created_at: "2026-11-30T00:00:00Z",
      updated_at: "2026-11-30T00:00:00Z",
      created_by: "test",
      updated_by: "test",
      deleted_at: null,
      lotId: baseLot.lotId,
      farmId: baseLot.farmId,
      timestamp: "2026-11-30",
      countriesSummary: "0 / 4",
      verdictStatus: "Blocked",
      verdictLabel: "HOLD — RE-CERTIFICATION REQUIRED",
      tone: "ochre",
      header: "HOLD",
      summary: "Expired e-PHT",
      files: [],
      extracted: baseLot,
      integrityAlert: {
        detected: true,
        summary: "Farm ID mismatch across dossier",
        conflicts: [
          {
            field: "farmId",
            details: "Farm ID mismatch between Doc 01 and Doc 04",
            conflictingFiles: ["01.pdf", "04.pdf"],
          },
        ],
      },
      steps: [],
      markets: [],
      preventedLossInrCr: 0,
    });
    expect(holdBrief.findings.length).toBeGreaterThan(0);

    const delayBrief = buildQualityManagerBrief({
      id: "QM-DELAY-1",
      created_at: "2026-11-30T00:00:00Z",
      updated_at: "2026-11-30T00:00:00Z",
      created_by: "test",
      updated_by: "test",
      deleted_at: null,
      lotId: baseLot.lotId,
      farmId: baseLot.farmId,
      timestamp: "2026-11-30",
      countriesSummary: "2 / 4",
      verdictStatus: "Partially Eligible",
      verdictLabel: "DELAY HARVEST",
      tone: "ochre",
      header: "DELAY HARVEST",
      summary: "Active withdrawal hold",
      files: [],
      extracted: buildBaselineExtractedLot({
        inputsUsed: [
          {
            name: "Oxytetracycline",
            applicationDate: "2026-11-18",
            applicationDateVerified: false,
            withdrawalDays: 21,
            withdrawalDaysVerified: false,
            sourceFile: "03.pdf",
            pageCitation: "Doc 03",
          },
        ],
      }),
      safeHarvestTimeline: {
        required: true,
        activeTreatmentWithdrawalHold: true,
        drugName: "Oxytetracycline",
        withdrawalDays: 21,
        drugAppliedDate: "2026-11-18",
        drugAppliedDateVerified: false,
        withdrawalDaysVerified: false,
        withdrawalCompleteDate: "2026-12-09",
        earliestEphtBookingDate: "2026-12-04",
        earliestSafeHarvestDate: "2026-12-09",
        plannedHarvestDate: "2026-11-30",
        daysShort: 9,
      },
      steps: [],
      markets: [
        {
          name: "EU",
          code: "EU",
          status: "Fail",
          tone: "crimson",
          measured: "145 ug/kg",
          limit: "100 ug/kg",
          reason: "Exceeds EU MRL",
          failingRule: "MRL_OTC_EXCEEDED",
        },
        {
          name: "USA",
          code: "USA",
          status: "Pass",
          tone: "sage",
          measured: "145 ug/kg",
          limit: "2000 ug/kg",
          reason: "Within US tolerance",
        },
      ],
      preventedLossInrCr: 0,
    });
    expect(delayBrief.findings.length).toBeGreaterThan(0);
  });
});
