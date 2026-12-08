import type { ExtractedAnalyte, ExtractedLotData } from "@/types/audit";

/** Builds a baseline clean 4-analyte laboratory panel with zero detected residues. */
export function buildCleanCoreAnalytes(otcUgKg = 0): ExtractedAnalyte[] {
  return [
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
      measuredUgKg: otcUgKg,
      explicitlyPrinted: true,
      pageCitation: "Doc 04",
    },
  ];
}

/** Shared deterministic lot extraction fixture matching verified 5-document baseline expectations. */
export function buildBaselineExtractedLot(overrides: Partial<ExtractedLotData> = {}): ExtractedLotData {
  return {
    lotId: "LOT-BASE-01",
    farmId: "MPEDA-AP-NLR-09214",
    pondNumber: "P-04",
    species: "Litopenaeus vannamei",
    gpsCoordinates: "14.44 N, 80.15 E",
    hatchery: "SHAPHARI Hatchery",
    stockingDate: "2026-08-10",
    inputsUsed: [],
    inputsAndDates: ["Probiotics only"],
    labAnalytesUgKg: buildCleanCoreAnalytes(0),
    ephtIssueDate: "2026-11-20",
    ephtIssueDateVerified: true,
    ePhtAgeDays: 10,
    samplingLeadDays: 10,
    harvestDate: "2026-11-30",
    harvestDateVerified: true,
    tonnageMt: 4.5,
    tonnageVerified: true,
    labDataExtracted: true,
    documentClaims: [],
    pageCitations: ["Doc 04"],
    extractionSource: "deterministic-parser",
    ...overrides,
  };
}
