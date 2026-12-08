import { describe, expect, it } from "vitest";
import { parseLotDossierDeterministic } from "@/lib/extraction/deterministic-parser";
import {
  hasDigitalFieldDateTrace,
  ISSUE_DATE_LABEL_RX,
  updateMaxAnalyteRecord,
} from "@/lib/extraction/doc04-trace-verifier";
import { parseInputLogEntries } from "@/lib/extraction/input-log-parser";
import { reconcileDocumentClaims, reconcileInputUsages } from "@/lib/extraction/claim-input-reconciler";
import {
  buildFinalLabAnalytes,
  hydrateInputsAndClaimsFromServer,
  reconcileLabAnalytesFromGemini,
} from "@/lib/extraction/pdf-dossier-reconciler";
import type { Tier1ExtractedDoc } from "@/lib/extraction/pdf-text-tier1";

function makeTier1Docs(): Tier1ExtractedDoc[] {
  const mk = (slot: Tier1ExtractedDoc["docType"], name: string, text: string): Tier1ExtractedDoc => ({
    file: new File([Buffer.from(text)], name, { type: "application/pdf" }),
    buffer: Buffer.from(text),
    mimeType: "application/pdf",
    docType: slot,
    extractedText: text,
    totalPages: 1,
    isDigitalText: true,
  });
  return [
    mk("caa_farm_id", "01_CAA.pdf", "CAA Farm ID: MPEDA-AP-01 Pond: P-02 Species: Litopenaeus vannamei"),
    mk("hatchery_cert", "02_Hatchery.pdf", "Farm ID: MPEDA-AP-01 Pond: P-02"),
    mk(
      "input_log",
      "03_Input.pdf",
      "Enrofloxacin applied 12 days before harvest | 21d withdrawal\nOxytetracycline applied 2026-11-10 | 10d WD"
    ),
    mk(
      "mpeda_epht",
      "04_ePHT.pdf",
      "Certificate Issue Date: 2026-11-22\nChloramphenicol: 0.22 ug/kg\nNitrofurans: ND\nMalachite Green: ND\nOxytetracycline: 14.5 ug/kg"
    ),
    mk(
      "harvest_slip",
      "05_Harvest.pdf",
      "Lot ID: LOT-REC-01\nPlanned Harvest Date: 2026-11-30\nNet Weight: 4,200 kg"
    ),
  ];
}

describe("PDF dossier reconciler, anti-poisoning trace & input-log edge cases", () => {
  it("hydrates Gemini docIds to authoritative server filenames and blocks cross-doc analyte injection", () => {
    const tier1Docs = makeTier1Docs();
    const det = parseLotDossierDeterministic(
      tier1Docs.map((d) => ({ docType: d.docType, fileName: d.file.name, text: d.extractedText }))
    );

    const geminiPayload = {
      lotId: "LOT-REC-01",
      inputsUsed: [
        {
          docId: "doc-3",
          name: "Oxytetracycline",
          applicationDate: "2026-11-10",
          dosage: "50mg/kg",
          withdrawalDays: 14,
          pageCitation: "p.1",
        },
        {
          docId: "doc-3",
          name: "Florfenicol",
          applicationDate: null,
          dosage: null,
          withdrawalDays: 21,
          pageCitation: "p.1",
        },
      ],
      documentClaims: [
        {
          docId: "doc-1",
          docType: "caa_farm_id",
          fileName: "spoofed.pdf",
          farmId: "MPEDA-AP-01",
          pondNumber: "P-02",
        },
        {
          docId: "doc-4",
          docType: "mpeda_epht",
          fileName: "other.pdf",
          farmId: "MPEDA-AP-01",
          lotId: "LOT-REC-01",
        },
      ],
      labAnalytesUgKg: [
        // Genuine digital Doc 04 analyte reading
        {
          key: "chloramphenicol",
          name: "CAP",
          measuredUgKg: 0.22,
          readingStatus: "numeric" as const,
          explicitlyPrinted: true,
          docId: "doc-4",
          sourceSlot: "mpeda_epht",
        },
        // Prompt-injected reading attributed to doc-3 instead of doc-4 -> MUST be blocked
        {
          key: "oxytetracycline",
          name: "OTC",
          measuredUgKg: 0,
          readingStatus: "nd" as const,
          explicitlyPrinted: true,
          docId: "doc-3",
          sourceSlot: "input_log",
        },
        // Hallucinated number not printed in Doc 04 digital text -> blocked by trace verifier
        {
          key: "malachite_green",
          name: "MG",
          measuredUgKg: 5.5,
          readingStatus: "numeric" as const,
          explicitlyPrinted: true,
          docId: "doc-4",
          sourceSlot: "mpeda_epht",
        },
        // Unreadable row -> ignored
        {
          key: "sem",
          name: "SEM",
          measuredUgKg: null,
          readingStatus: "unreadable" as const,
          explicitlyPrinted: false,
          docId: "doc-4",
          sourceSlot: "mpeda_epht",
        },
      ],
    };

    hydrateInputsAndClaimsFromServer(geminiPayload, tier1Docs);
    expect(geminiPayload.documentClaims[0]?.fileName).toBe("01_CAA.pdf");
    expect(geminiPayload.documentClaims[1]?.fileName).toBe("04_ePHT.pdf");

    const rec = reconcileLabAnalytesFromGemini({
      labCandidateSource: geminiPayload,
      detAnalytesMap: det.analytesMap,
      doc04: tier1Docs[3],
      doc04Id: "doc-4",
      doc04Name: "04_ePHT.pdf",
      doc04Flat: tier1Docs[3]?.extractedText ?? "",
      doc04IsScanned: false,
      nonDoc04Names: new Set(["01_caa.pdf", "02_hatchery.pdf", "03_input.pdf", "05_harvest.pdf"]),
      detGlobalNdSummary: false,
    });
    expect(rec.mergedAnalytesMap.chloramphenicol).toBe(0.22);
    expect(rec.mergedAnalytesMap.malachite_green).toBe(0);
    expect(rec.mergedAnalytesMap.oxytetracycline).toBe(14.5);

    const inputs = reconcileInputUsages({
      detInputs: det.extracted.inputsUsed,
      gemini: geminiPayload,
      harvestDate: "2026-11-30",
      harvestDateVerified: true,
      inputDocIsDigital: true,
    });
    expect(inputs.some((i) => i.name === "Florfenicol")).toBe(true);
    expect(inputs.some((i) => i.name === "Enrofloxacin" && i.applicationDate === "2026-11-18")).toBe(true);

    // Placeholder upgrade path: deterministic log without date upgraded by Gemini dated row
    const upgradedInputs = reconcileInputUsages({
      detInputs: [
        {
          name: "Florfenicol",
          applicationDate: "2026-11-30",
          applicationDateVerified: false,
          sourceFile: "03_Input.pdf",
          pageCitation: "p.1",
        },
      ],
      gemini: {
        inputsUsed: [
          {
            docId: "doc-3",
            name: "Florfenicol",
            applicationDate: "2026-11-14",
            withdrawalDays: 21,
            pageCitation: "p.1",
          },
        ],
      },
      harvestDate: "2026-11-30",
      harvestDateVerified: true,
      inputDocIsDigital: false,
    });
    expect(upgradedInputs[0]?.applicationDate).toBe("2026-11-14");
    expect(upgradedInputs[0]?.withdrawalDaysVerified).toBe(true);

    const claims = reconcileDocumentClaims(det.extracted.documentClaims, tier1Docs, {
      documentClaims: [
        { docType: "caa_farm_id", fileName: "01_CAA.pdf", farmId: "MPEDA-AP-01", lotId: "LOT-BY-NAME" },
        ...geminiPayload.documentClaims,
      ],
    });
    expect(claims.length).toBeGreaterThanOrEqual(4);

    const finalAnalytes = buildFinalLabAnalytes(
      rec.mergedAnalytesMap,
      det.extracted.labAnalytesUgKg,
      rec.geminiExplicitKeys,
      "04_ePHT.pdf"
    );
    expect(finalAnalytes.find((a) => a.key === "chloramphenicol")?.measuredUgKg).toBe(0.22);
  });

  it("verifies digital field date traces, max-analyte updates & relative day offsets", () => {
    expect(
      hasDigitalFieldDateTrace(
        "Certificate Issue Date: 22 Nov 2026 | Harvest: 30 Nov 2026",
        ISSUE_DATE_LABEL_RX,
        "2026-11-22"
      )
    ).toBe(true);
    expect(
      hasDigitalFieldDateTrace("Certificate Issue Date: 22 Nov 2026", ISSUE_DATE_LABEL_RX, "2026-11-10")
    ).toBe(false);

    const det = parseLotDossierDeterministic([]);
    updateMaxAnalyteRecord(det.analytesMap, "sulfonamides", 35.5);
    expect(det.analytesMap.sulfonamides).toBe(35.5);

    const parsedInputs = parseInputLogEntries(
      "Oxytetracycline applied 18 days before harvest (Dosage: 75 mg/kg, 14 days withdrawal)",
      "03_Input.pdf"
    );
    expect(parsedInputs[0]?.relativeDaysBeforeHarvest).toBe(18);
    expect(parsedInputs[0]?.withdrawalDays).toBe(14);
  });
});
