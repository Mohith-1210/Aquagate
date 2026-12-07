import { describe, expect, it } from "vitest";
import { evaluateCompliance, isCoreResiduePanelComplete } from "@/lib/compliance/compliance-engine";
import { normalizeLiveFdaRows } from "@/lib/compliance/fda-client";
import { calculateShaphariClusterSamples } from "@/lib/compliance/shaphari-sampling";
import type { ExtractedLotData } from "@/types/audit";

function makeBaseExtracted(overrides: Partial<ExtractedLotData> = {}): ExtractedLotData {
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

describe("4-Market compliance rules, CAA 75 bans & SHAPHARI sampling", () => {
  it("clears all 4 export destinations when all core analytes are ND and e-PHT <= 20d", () => {
    const out = evaluateCompliance(makeBaseExtracted());
    expect(out.caaBannedDetected).toBe(false);
    expect(out.ephtValid).toBe(true);
    expect(out.corePanelComplete).toBe(true);
    expect(out.markets.USA.status).toBe("PASS");
    expect(out.markets.EU.status).toBe("PASS");
    expect(out.markets.Japan.status).toBe("PASS");
    expect(out.markets.China.status).toBe("PASS");
  });

  it("blocks USA/Japan/China while permitting EU when CAP=0.10 (< EU 0.15 RPA) or blocks all when CAP > 0.15", () => {
    const lowCap = evaluateCompliance(
      makeBaseExtracted({
        labAnalytesUgKg: [
          {
            key: "chloramphenicol",
            name: "Chloramphenicol",
            measuredUgKg: 0.1,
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
    expect(lowCap.caaBannedDetected).toBe(true);
    expect(lowCap.markets.USA.status).toBe("FAIL");
    expect(lowCap.markets.Japan.status).toBe("FAIL");
    expect(lowCap.markets.China.status).toBe("FAIL");

    const highCap = evaluateCompliance(
      makeBaseExtracted({
        labAnalytesUgKg: [
          {
            key: "chloramphenicol",
            name: "Chloramphenicol",
            measuredUgKg: 0.22,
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
    expect(highCap.markets.EU.status).toBe("FAIL");
  });

  it("blocks exports on standalone CAA-banned Doc 03 inputs (Furazolidone, Colistin, Nitroimidazoles)", () => {
    const out = evaluateCompliance(
      makeBaseExtracted({
        inputsUsed: [
          { name: "Furazolidone", applicationDate: "2026-10-10", sourceFile: "03.pdf", pageCitation: "p.1" },
          { name: "Metronidazole", applicationDate: "2026-10-12", sourceFile: "03.pdf", pageCitation: "p.1" },
        ],
      })
    );
    expect(out.caaBannedDetected).toBe(true);
    expect(out.bannedFindings.length).toBeGreaterThanOrEqual(2);
    expect(out.markets.USA.status).toBe("FAIL");
    expect(out.markets.EU.status).toBe("FAIL");
    expect(out.markets.Japan.status).toBe("FAIL");
    expect(out.markets.China.status).toBe("FAIL");
  });

  it("differentiates OTC MRLs across markets (240 µg/kg fails EU/Japan/China, passes USA TTL)", () => {
    const out = evaluateCompliance(
      makeBaseExtracted({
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
            measuredUgKg: 240,
            explicitlyPrinted: true,
            pageCitation: "Doc 04",
          },
        ],
      })
    );
    expect(out.caaBannedDetected).toBe(false);
    expect(out.markets.USA.status).toBe("PASS");
    expect(out.markets.EU.status).toBe("FAIL");
    expect(out.markets.Japan.status).toBe("FAIL");
    expect(out.markets.China.status).toBe("FAIL");
  });

  it("fails markets when any of the 4 core analytes was omitted (no implicit ND assumption)", () => {
    const partial = makeBaseExtracted({
      labAnalytesUgKg: [
        {
          key: "chloramphenicol",
          name: "Chloramphenicol",
          measuredUgKg: 0,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
      ],
    });
    expect(isCoreResiduePanelComplete(partial)).toBe(false);
    const out = evaluateCompliance(partial);
    expect(out.markets.USA.failingRule).toBe("INCOMPLETE_RESIDUE_PANEL");
  });

  it("computes MPEDA SHAPHARI ceil(sqrt(N)) + 1 sampling bounds accurately", () => {
    expect(calculateShaphariClusterSamples(1).requiredPondsToSample).toBe(1);
    expect(calculateShaphariClusterSamples(4).rawFormulaCount).toBe(3);
    expect(calculateShaphariClusterSamples(4).requiredPondsToSample).toBe(3);
    expect(calculateShaphariClusterSamples(5).requiredPondsToSample).toBe(4);
    expect(calculateShaphariClusterSamples(100).requiredPondsToSample).toBe(11);
  });

  it("normalizes live FDA refusal API rows cleanly", () => {
    const normalized = normalizeLiveFdaRows([
      {
        "FEI Number": "3001234567",
        ProductCodeDescription: "Shrimp Penaeus vannamei (Frozen Raw)",
        RefusalCharges: "CHLORAMPHENICOL RESIDUE · IA 16-124",
        CountryName: "India",
        RefusalDate: "2026-10-15",
      },
    ]);
    expect(normalized[0]?.product).toContain("Penaeus vannamei");
    expect(normalized[0]?.substance).toContain("CHLORAMPHENICOL");
  });
});
