import { describe, expect, it } from "vitest";
import { CAA_BANNED_ANALYTE_KEYS, CAA_BANNED_INPUT_SPECS } from "@/lib/compliance/caa-ban-registry";
import {
  addDaysIso,
  diffCalendarDays,
  extractCanonicalInputSubstanceNames,
  normalizeDateToIso,
  parseAnalyteReadings,
  parseLotDossierDeterministic,
} from "@/lib/extraction/deterministic-parser";
import { hasDoc04DigitalContentTrace } from "@/lib/extraction/doc04-trace-verifier";
import {
  assignOptimalOneToOneSlots,
  classifyDocumentByContentAndName,
} from "@/lib/extraction/document-parser";
import { extractUnicodeTextFromPdf } from "@/lib/extraction/pdf-text-tier1";
import { buildPdfBufferFromLines } from "./fixtures/pdf-dossier-fixtures";

describe("Deterministic extraction, normalization & document classification", () => {
  it("normalizes mg/kg and ppm into µg/kg without fabrication", () => {
    const res = parseAnalyteReadings(
      "Chloramphenicol: 0.0002 mg/kg | Oxytetracycline: 0.15 ppm | AOZ: ND | Malachite Green: 0.00 ug/kg"
    );
    expect(res.analytes.chloramphenicol).toBeCloseTo(0.2, 6);
    expect(res.analytes.oxytetracycline).toBeCloseTo(150, 6);
    expect(res.analytes.aoz).toBe(0);
    expect(res.analytes.malachite_green).toBe(0);
    expect(res.explicitlyPrintedKeys.has("aoz")).toBe(true);
    expect(res.explicitlyPrintedKeys.has("malachite_green")).toBe(true);
  });

  it("handles parenthesized (ND), N.D. LOD guards, and spaced Nitrofurans headers", () => {
    const parsed = parseAnalyteReadings(
      "Nitrofurans (AOZ / AMOZ / AHD / SEM): ND\nChloramphenicol N.D. (0.10 ug/kg)\nMalachite Green (ND)"
    );
    expect(parsed.explicitlyPrintedKeys.has("nitrofurans")).toBe(true);
    expect(parsed.explicitlyPrintedKeys.has("aoz")).toBe(true);
    expect(parsed.explicitlyPrintedKeys.has("amoz")).toBe(true);
    expect(parsed.explicitlyPrintedKeys.has("ahd")).toBe(true);
    expect(parsed.explicitlyPrintedKeys.has("sem")).toBe(true);
    expect(parsed.analytes.chloramphenicol).toBe(0);
    expect(parsed.details.chloramphenicol.raw).toBe("N.D.");

    expect(
      hasDoc04DigitalContentTrace({
        doc04Flat: "Chloramphenicol N.D. (0.10 ug/kg)",
        canon: "chloramphenicol",
        status: "numeric",
        val: 0.1,
        detAnalytesMap: parsed.analytes,
        detGlobalNdOk: false,
      })
    ).toBe(false);
    expect(
      hasDoc04DigitalContentTrace({
        doc04Flat: "Chloramphenicol N.D. (0.10 ug/kg)",
        canon: "chloramphenicol",
        status: "nd",
        val: 0,
        detAnalytesMap: parsed.analytes,
        detGlobalNdOk: false,
      })
    ).toBe(true);
  });

  it("extracts wrapped harvest weight and rejects ice/feed-only weights", () => {
    const valid = parseLotDossierDeterministic([
      { docType: "caa_farm_id", fileName: "01.pdf", text: "CAA-AP-55110 Pond ID: P04" },
      { docType: "hatchery_cert", fileName: "02.pdf", text: "Litopenaeus vannamei" },
      {
        docType: "input_log",
        fileName: "03.pdf",
        text: "Oxytetracycline applied 2026-11-15; standard feed only thereafter",
      },
      { docType: "mpeda_epht", fileName: "04.pdf", text: "Issue Date: 2026-11-24 | Chloramphenicol (ND)" },
      {
        docType: "harvest_slip",
        fileName: "05.pdf",
        text: "Lot ID: LOT-WRAP\nPlanned Harvest Date: 2026-11-30\nNet Weight:\n4,857\nkg (excluding ice)",
      },
    ]);
    expect(valid.extracted.pondNumber).toBe("P-04");
    expect(valid.extracted.tonnageVerified).toBe(true);
    expect(valid.extracted.tonnageMt).toBe(4.857);
    expect(valid.extracted.inputsUsed).toHaveLength(1);
    expect(valid.extracted.inputsUsed[0]?.name).toBe("Oxytetracycline");

    const iceOnly = parseLotDossierDeterministic([
      { docType: "caa_farm_id", fileName: "01.pdf", text: "Farm ID: AP-01" },
      { docType: "hatchery_cert", fileName: "02.pdf", text: "Seed Cert" },
      { docType: "input_log", fileName: "03.pdf", text: "Probiotics" },
      { docType: "mpeda_epht", fileName: "04.pdf", text: "Issue Date: 2026-11-24 | Chloramphenicol: ND" },
      {
        docType: "harvest_slip",
        fileName: "05.pdf",
        text: "Lot ID: LOT-ICE | Planned Harvest Date: 2026-11-30 | Flake Ice Quantity: 2,500 kg",
      },
    ]);
    expect(iceOnly.extracted.tonnageVerified).toBe(false);
  });

  it("parses expanded CAA prohibited chemical classes and input names", () => {
    expect(CAA_BANNED_ANALYTE_KEYS.has("nitroimidazoles")).toBe(true);
    expect(CAA_BANNED_ANALYTE_KEYS.has("colistin")).toBe(true);
    expect(CAA_BANNED_ANALYTE_KEYS.has("vancomycin")).toBe(true);
    expect(CAA_BANNED_INPUT_SPECS.some((s) => s.rx.test("Dimetridazole premix"))).toBe(true);
    expect(extractCanonicalInputSubstanceNames("Ciprofloxacin + Furazolidone")).toEqual([
      "Nitrofurans",
      "Ciprofloxacin",
    ]);
  });

  it("extracts compressed digital PDF Unicode text via Tier 1 unpdf cleanly", async () => {
    const pdfBuf = buildPdfBufferFromLines([
      "Lot ID: LOT-PDF-01",
      "Chloramphenicol: 0.45 ug/kg",
      "Issue Date: 2026-11-24",
    ]);
    const out = await extractUnicodeTextFromPdf(pdfBuf);
    expect(out.totalPages).toBe(1);
    expect(out.text).toContain("LOT-PDF-01");
    expect(out.text).toContain("Chloramphenicol: 0.45 ug/kg");
  });

  it("assigns 1-to-1 slots cleanly and parses date utilities accurately", () => {
    expect(normalizeDateToIso("24 Nov 2026")).toBe("2026-11-24");
    expect(diffCalendarDays("2026-11-30", "2026-11-10")).toBe(20);
    expect(addDaysIso("2026-11-10", 28)).toBe("2026-12-08");

    const cls1 = classifyDocumentByContentAndName(
      "scan_a.pdf",
      "Coastal Aquaculture Authority Registration Form-IV Certificate of Registration Water Spread Area Farm ID"
    );
    const cls2 = classifyDocumentByContentAndName(
      "scan_b.pdf",
      "MPEDA e-PHT Pre-Harvest Test Lab Report LC-MS/MS NABL Analyte Residue ug/kg Chloramphenicol"
    );
    expect(cls1.docType).toBe("caa_farm_id");
    expect(cls2.docType).toBe("mpeda_epht");

    const assigned = assignOptimalOneToOneSlots(
      [cls1, { ...cls1, fileName: "duplicate.pdf", confidence: "low" }, cls2],
      new Set()
    );
    const assignedSlots = assigned.map((a) => a.docType);
    expect(assignedSlots.filter((s) => s === "caa_farm_id")).toHaveLength(1);
    expect(assigned[2]?.docType).toBe("mpeda_epht");
  });
});
