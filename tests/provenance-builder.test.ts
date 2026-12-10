import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseLotDossierDeterministic } from "@/lib/extraction/deterministic-parser";
import type { GeminiParsedResponse } from "@/lib/extraction/gemini-ocr-client";
import { buildDossierProvenance, sanitizeProvenanceSnippet } from "@/lib/extraction/provenance-builder";
import { extractDocumentTextTier1, type Tier1ExtractedDoc } from "@/lib/extraction/pdf-text-tier1";
import type { MandatoryDocKey } from "@/types/audit";

const LOT_DOC_SLOTS: ReadonlyArray<{ file: string; docType: MandatoryDocKey }> = [
  { file: "01_CAA_Farm_ID.pdf", docType: "caa_farm_id" },
  { file: "02_Hatchery_Seed_Cert.pdf", docType: "hatchery_cert" },
  { file: "03_Farm_Input_Medicine_Log.pdf", docType: "input_log" },
  { file: "04_MPEDA_ePHT_Lab_Report.pdf", docType: "mpeda_epht" },
  { file: "05_Harvest_Batch_Slip.pdf", docType: "harvest_slip" },
];

async function buildTier1DocsFromSample(sampleDirName: string): Promise<Tier1ExtractedDoc[]> {
  const dir = path.resolve(process.cwd(), "samples", sampleDirName);
  return Promise.all(
    LOT_DOC_SLOTS.map(async ({ file, docType }) => {
      const buf = fs.readFileSync(path.join(dir, file));
      const f = new File([new Uint8Array(buf)], file, { type: "application/pdf" });
      const t1 = await extractDocumentTextTier1(buf, "application/pdf");
      return {
        file: f,
        buffer: buf,
        mimeType: "application/pdf",
        docType,
        extractedText: t1.text,
        pageTexts: t1.pageTexts,
        totalPages: t1.totalPages,
        isDigitalText: t1.isDigitalText,
      };
    })
  );
}

describe("provenance-builder", () => {
  it("strips control characters and bounds snippets to 120 chars", () => {
    const dirty = `\u0000\u0007Chloramphenicol:\t0.22 ug/kg\n\u001F${"X".repeat(160)}`;
    const clean = sanitizeProvenanceSnippet(dirty);
    expect(clean.length).toBeLessThanOrEqual(120);
    expect(/[\u0000-\u001F\u007F-\u009F]/.test(clean)).toBe(false);
    expect(clean.startsWith("Chloramphenicol: 0.22 ug/kg")).toBe(true);
  });

  it("derives VERIFIED, SINGLE_SOURCE, CONFLICT, and OCR_ONLY deterministically", async () => {
    const tier1Docs = await buildTier1DocsFromSample("lot-01-blocked-lot-in-2026-0842");
    const det = parseLotDossierDeterministic(
      tier1Docs.map((d) => ({ docType: d.docType, fileName: d.file.name, text: d.extractedText }))
    );

    // 1. SINGLE_SOURCE (Gemini unavailable)
    const singleProv = buildDossierProvenance({
      extracted: det.extracted,
      det,
      tier1Docs,
      gemini: null,
      geminiDoc04Isolated: null,
    });
    expect(singleProv.length).toBeGreaterThan(0);
    expect(singleProv.every((r) => r.agreement === "SINGLE_SOURCE")).toBe(true);
    expect(singleProv.every((r) => r.decidesVerdict === true)).toBe(true);

    // 2. VERIFIED vs CONFLICT with Gemini response
    const mixedGemini: GeminiParsedResponse = {
      lotId: det.extracted.lotId,
      farmId: det.extracted.farmId,
      pondNumber: det.extracted.pondNumber,
      species: det.extracted.species,
      ephtIssueDate: det.extracted.ephtIssueDate,
      harvestDate: det.extracted.harvestDate,
      harvestDateKind: "planned",
      inputsUsed: det.extracted.inputsUsed.map((i) => ({
        docId: "doc-3",
        name: i.name,
        applicationDate: i.applicationDate,
        withdrawalDays: i.withdrawalDays ?? null,
      })),
      labAnalytesUgKg: [
        {
          key: "chloramphenicol",
          name: "Chloramphenicol",
          measuredUgKg: 0.01, // Conflicts with deterministic 0.22 ug/kg
          readingStatus: "numeric",
          explicitlyPrinted: true,
          docId: "doc-4",
          sourceSlot: "mpeda_epht",
        },
        {
          key: "oxytetracycline",
          name: "Oxytetracycline",
          measuredUgKg: 18.4, // Matches deterministic 18.4
          readingStatus: "numeric",
          explicitlyPrinted: true,
          docId: "doc-4",
          sourceSlot: "mpeda_epht",
        },
      ],
    };

    const dualProv = buildDossierProvenance({
      extracted: det.extracted,
      det,
      tier1Docs,
      gemini: mixedGemini,
      geminiDoc04Isolated: null,
    });
    expect(dualProv.find((r) => r.fieldKey === "doc04.chloramphenicol.valueUgKg")?.agreement).toBe(
      "CONFLICT"
    );
    expect(dualProv.find((r) => r.fieldKey === "doc04.oxytetracycline.valueUgKg")?.agreement).toBe(
      "VERIFIED"
    );
    expect(dualProv.find((r) => r.fieldKey === "doc04.epht.issueDate")?.agreement).toBe("VERIFIED");
    expect(dualProv.find((r) => r.fieldKey === "doc05.harvestDate")?.agreement).toBe("VERIFIED");

    // 3. OCR_ONLY + page: null when Doc 04 is scanned
    const scannedTier1 = tier1Docs.map((d) =>
      d.docType === "mpeda_epht" ? { ...d, isDigitalText: false, pageTexts: [] } : d
    );
    const ocrProv = buildDossierProvenance({
      extracted: det.extracted,
      det,
      tier1Docs: scannedTier1,
      gemini: mixedGemini,
      geminiDoc04Isolated: mixedGemini,
    });
    const ocrCap = ocrProv.find((r) => r.fieldKey === "doc04.chloramphenicol.valueUgKg");
    expect(ocrCap?.source).toBe("ocr");
    expect(ocrCap?.agreement).toBe("OCR_ONLY");
    expect(ocrCap?.page).toBeNull();
  });

  it("keeps stable deciding fieldKeys across all 5 sample lots", async () => {
    const sampleFolders = [
      "lot-01-blocked-lot-in-2026-0842",
      "lot-02-cleared-export",
      "lot-03-split-market-withdrawal",
      "lot-04-hold-recertification",
      "lot-05-poisoned-dossier",
    ];

    for (const folder of sampleFolders) {
      const tier1Docs = await buildTier1DocsFromSample(folder);
      const det = parseLotDossierDeterministic(
        tier1Docs.map((d) => ({ docType: d.docType, fileName: d.file.name, text: d.extractedText }))
      );
      const prov = buildDossierProvenance({
        extracted: det.extracted,
        det,
        tier1Docs,
        gemini: null,
        geminiDoc04Isolated: null,
      });
      const keys = prov.map((r) => r.fieldKey);
      expect(keys).toEqual(
        expect.arrayContaining([
          "doc04.chloramphenicol.valueUgKg",
          "doc04.aoz.valueUgKg",
          "doc04.malachite_green.valueUgKg",
          "doc04.oxytetracycline.valueUgKg",
          "doc04.epht.issueDate",
          "doc05.harvestDate",
          "all.farmId",
          "all.pondNumber",
          "all.lotId",
          "all.species",
        ])
      );
      expect(prov.filter((r) => r.decidesVerdict).every((r) => r.page === 1)).toBe(true);
    }
  });

  it("matches analyte names with their own page, distinguishes unprinted zeros, and catches second-application date mismatches", () => {
    const tier1Docs: Tier1ExtractedDoc[] = [
      {
        file: new File(["farm"], "01_CAA_Farm_ID.pdf", { type: "application/pdf" }),
        buffer: Buffer.from("farm"),
        mimeType: "application/pdf",
        docType: "caa_farm_id",
        extractedText: "Farm ID: MPEDA-AP-01 Pond: P-01 Species: Litopenaeus vannamei",
        pageTexts: ["Farm ID: MPEDA-AP-01 Pond: P-01 Species: Litopenaeus vannamei"],
        totalPages: 1,
        isDigitalText: true,
      },
      {
        file: new File(["log"], "03_Farm_Input_Medicine_Log.pdf", { type: "application/pdf" }),
        buffer: Buffer.from("log"),
        mimeType: "application/pdf",
        docType: "input_log",
        extractedText:
          "Oxytetracycline | Applied: 2026-11-05 | 14 days withdrawal\nOxytetracycline | Applied: 2026-11-18 | 14 days withdrawal",
        pageTexts: [
          "Oxytetracycline | Applied: 2026-11-05 | 14 days withdrawal\nOxytetracycline | Applied: 2026-11-18 | 14 days withdrawal",
        ],
        totalPages: 1,
        isDigitalText: true,
      },
      {
        file: new File(["lab"], "04_MPEDA_ePHT_Lab_Report.pdf", { type: "application/pdf" }),
        buffer: Buffer.from("lab"),
        mimeType: "application/pdf",
        docType: "mpeda_epht",
        extractedText:
          "Chloramphenicol (LC-MS/MS): 0.20 ug/kg\nCertificate Issue Date: 2026-11-22\nOxytetracycline: 0.20 ug/kg",
        pageTexts: [
          "Chloramphenicol (LC-MS/MS): 0.20 ug/kg\nCertificate Issue Date: 2026-11-22",
          "Oxytetracycline: 0.20 ug/kg",
        ],
        totalPages: 2,
        isDigitalText: true,
      },
      {
        file: new File(["slip"], "05_Harvest_Batch_Slip.pdf", { type: "application/pdf" }),
        buffer: Buffer.from("slip"),
        mimeType: "application/pdf",
        docType: "harvest_slip",
        extractedText: "Lot ID: LOT-MULTI-01 Planned Harvest Date: 2026-11-30",
        pageTexts: ["Lot ID: LOT-MULTI-01 Planned Harvest Date: 2026-11-30"],
        totalPages: 1,
        isDigitalText: true,
      },
    ];

    const det = parseLotDossierDeterministic(
      tier1Docs.map((d) => ({ docType: d.docType, fileName: d.file.name, text: d.extractedText }))
    );
    det.extracted.inputsUsed = [
      {
        name: "Oxytetracycline",
        applicationDate: "2026-11-05",
        withdrawalDays: 14,
        sourceFile: "03_Farm_Input_Medicine_Log.pdf",
        pageCitation: "p.1",
      },
      {
        name: "Oxytetracycline",
        applicationDate: "2026-11-18",
        withdrawalDays: 14,
        sourceFile: "03_Farm_Input_Medicine_Log.pdf",
        pageCitation: "p.1",
      },
    ];
    det.extracted.labAnalytesUgKg = det.extracted.labAnalytesUgKg.map((a) =>
      a.key === "malachite_green" ? { ...a, measuredUgKg: 0, explicitlyPrinted: false } : a
    );

    const gemini: GeminiParsedResponse = {
      inputsUsed: [
        { docId: "doc-2", name: "Oxytetracycline", applicationDate: "2026-11-05", withdrawalDays: 14 },
        { docId: "doc-2", name: "Oxytetracycline", applicationDate: "2026-11-19", withdrawalDays: 14 },
      ],
    };

    const rows = buildDossierProvenance({
      extracted: det.extracted,
      det,
      tier1Docs,
      gemini,
      geminiDoc04Isolated: null,
    });

    const otcRow = rows.find((r) => r.fieldKey === "doc04.oxytetracycline.valueUgKg");
    expect(otcRow?.page).toBe(2);
    expect(otcRow?.rawSnippet).toContain("Oxytetracycline");

    const unreportedMg = rows.find((r) => r.fieldKey === "doc04.malachite_green.valueUgKg");
    expect(unreportedMg?.value).toBe("Not reported on Doc 04");

    const firstApp = rows.find((r) => r.fieldKey === "doc03.treatment[0].drug");
    const secondApp = rows.find((r) => r.fieldKey === "doc03.treatment[1].drug");
    expect(firstApp?.agreement).toBe("VERIFIED");
    expect(secondApp?.agreement).toBe("CONFLICT");
  });
});
