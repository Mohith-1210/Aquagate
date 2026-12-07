import { describe, expect, it } from "vitest";
import { evaluateCompliance } from "@/lib/compliance/compliance-engine";
import { evaluateIntegrityAndVerdict } from "@/lib/compliance/integrity-engine";
import type { ExtractedLotData } from "@/types/audit";

function buildLot(overrides: Partial<ExtractedLotData> = {}): ExtractedLotData {
  const farmId = overrides.farmId ?? "MPEDA-AP-NLR-09214";
  const pondNumber = overrides.pondNumber ?? "P-04";
  const species = overrides.species ?? "Litopenaeus vannamei";
  return {
    lotId: "LOT-INT-01",
    farmId,
    pondNumber,
    species,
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
    ephtIssueDate: "2026-11-10",
    ephtIssueDateVerified: true,
    ePhtAgeDays: 20,
    samplingLeadDays: 20,
    harvestDate: "2026-11-30",
    harvestDateVerified: true,
    tonnageMt: 5.0,
    tonnageVerified: true,
    labDataExtracted: true,
    documentClaims: [
      {
        docType: "caa_farm_id",
        fileName: "01.pdf",
        farmId,
        pondNumber,
        species,
        farmIdFromText: true,
        pondFromText: true,
        speciesFromText: true,
      },
      {
        docType: "hatchery_cert",
        fileName: "02.pdf",
        farmId,
        pondNumber,
        species,
        farmIdFromText: true,
        pondFromText: true,
        speciesFromText: true,
      },
      {
        docType: "input_log",
        fileName: "03.pdf",
        farmId,
        pondNumber,
        species,
        farmIdFromText: true,
        pondFromText: true,
        speciesFromText: true,
      },
      {
        docType: "mpeda_epht",
        fileName: "04.pdf",
        farmId,
        pondNumber,
        species,
        farmIdFromText: true,
        pondFromText: true,
        speciesFromText: true,
      },
      {
        docType: "harvest_slip",
        fileName: "05.pdf",
        farmId,
        pondNumber,
        species,
        farmIdFromText: true,
        pondFromText: true,
        speciesFromText: true,
      },
    ],
    pageCitations: ["Doc 04"],
    extractionSource: "deterministic-parser",
    ...overrides,
  };
}

describe("MPEDA e-PHT 20d/21d boundary, cross-doc integrity & safe harvest calculator", () => {
  it("strictly passes 20d e-PHT age (boundary pass) and holds at 21d e-PHT age (boundary fail)", () => {
    const lot20d = buildLot({ ephtIssueDate: "2026-11-10", harvestDate: "2026-11-30", ePhtAgeDays: 20 });
    const comp20 = evaluateCompliance(lot20d);
    const int20 = evaluateIntegrityAndVerdict(lot20d, comp20);
    expect(int20.ephtAgeDays).toBe(20);
    expect(int20.ephtExpired).toBe(false);
    expect(int20.verdict).toBe("CLEARED FOR EXPORT");
    expect(comp20.markets.EU.status).toBe("PASS");

    const lot21d = buildLot({ ephtIssueDate: "2026-11-09", harvestDate: "2026-11-30", ePhtAgeDays: 21 });
    const comp21 = evaluateCompliance(lot21d);
    const int21 = evaluateIntegrityAndVerdict(lot21d, comp21);
    expect(int21.ephtAgeDays).toBe(21);
    expect(int21.ephtExpired).toBe(true);
    expect(int21.ephtDaysOverdue).toBe(1);
    expect(comp21.markets.EU.status).toBe("FAIL");
    expect(comp21.markets.EU.failingRule).toBe("EPHT_EXPIRED");
    expect(int21.verdict).toBe("HOLD — RE-CERTIFICATION REQUIRED");
  });

  it("blocks cross-document Farm ID or Pond mismatches with HOLD — RE-CERTIFICATION REQUIRED", () => {
    const mismatchLot = buildLot();
    mismatchLot.documentClaims[2] = {
      docType: "input_log",
      fileName: "03_Input_Log.pdf",
      farmId: "MPEDA-AP-OTHER-99999",
      pondNumber: "P-09",
      species: "Litopenaeus vannamei",
      farmIdFromText: true,
      pondFromText: true,
      speciesFromText: true,
    };
    const comp = evaluateCompliance(mismatchLot);
    const integrity = evaluateIntegrityAndVerdict(mismatchLot, comp);
    expect(integrity.crossDocMismatch).toBe(true);
    expect(integrity.integrityAlert.conflicts.length).toBeGreaterThanOrEqual(2);
    expect(integrity.verdict).toBe("HOLD — RE-CERTIFICATION REQUIRED");
    expect(integrity.preventedLossInrCr).toBeGreaterThan(0);
  });

  it("computes Safe Harvest delay for incomplete withdrawal period and picks longest active drug hold", () => {
    const delayed = buildLot({
      ephtIssueDate: "2026-11-24",
      harvestDate: "2026-11-30",
      ePhtAgeDays: 6,
      inputsUsed: [
        {
          name: "Oxytetracycline",
          applicationDate: "2026-11-18",
          withdrawalDays: 14,
          withdrawalDaysVerified: true,
          sourceFile: "03.pdf",
          pageCitation: "p.1",
        },
        {
          name: "Florfenicol",
          applicationDate: "2026-11-15",
          withdrawalDays: 21,
          withdrawalDaysVerified: true,
          sourceFile: "03.pdf",
          pageCitation: "p.1",
        },
      ],
    });
    const comp = evaluateCompliance(delayed);
    const integrity = evaluateIntegrityAndVerdict(delayed, comp);
    expect(integrity.verdict).toBe("DELAY HARVEST");
    expect(integrity.safeHarvestDelayDays).toBe(6);
    expect(integrity.safeHarvestDate).toBe("2026-12-06");
    expect(integrity.safeHarvestTimeline?.drugName).toBe("Florfenicol");
  });

  it("holds cleanly when planned harvest date is unverified in Doc 05", () => {
    const unverified = buildLot({
      harvestDate: "",
      harvestDateVerified: false,
      ephtIssueDateVerified: false,
      ePhtAgeDays: -1,
    });
    const comp = evaluateCompliance(unverified);
    const integrity = evaluateIntegrityAndVerdict(unverified, comp);
    expect(integrity.verdict).toBe("HOLD — RE-CERTIFICATION REQUIRED");
    expect(integrity.header).toContain("Missing Doc 05 Harvest Date");
  });
});
