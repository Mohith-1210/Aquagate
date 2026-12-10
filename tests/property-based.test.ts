import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { evaluateCompliance } from "@/lib/compliance/compliance-engine";
import { REGULATORY_TIMING } from "@/lib/compliance/substance-registry";
import { parseAnalyteReadings } from "@/lib/extraction/analyte-parser";
import { addDaysIso, diffCalendarDays } from "@/lib/extraction/deterministic-parser";
import { buildBaselineExtractedLot } from "./fixtures/audit-fixtures";

describe("M2 Property-Based Compliance & Unit Invariants", () => {
  it("converts mg/kg, ppm, and ng/kg to ug/kg within 1e-9 relative precision", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 50_000 }),
        fc.constantFrom("mg/kg", "ppm", "ng/kg"),
        (milliUnits, unit) => {
          const inputVal = milliUnits / 1000;
          const text = `Oxytetracycline LC-MS/MS ${inputVal.toFixed(3)} ${unit}`;
          const parsed = parseAnalyteReadings(text);
          const expectedUgKg = unit === "ng/kg" ? inputVal / 1000 : inputVal * 1000;
          const actual = parsed.analytes.oxytetracycline;
          const relErr = Math.abs(actual - expectedUgKg) / Math.max(expectedUgKg, 1e-12);
          expect(relErr).toBeLessThan(1e-9);
        }
      ),
      { numRuns: 100 }
    );
  });

  it("diffCalendarDays agrees with UTC epoch-day delta across leap days, month ends, and arbitrary spans", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 3650 }),
        fc.integer({ min: -120, max: 365 }),
        (baseOffsetDays, deltaDays) => {
          const baseDate = addDaysIso("2024-01-01", baseOffsetDays);
          const laterDate = addDaysIso(baseDate, deltaDays);
          expect(diffCalendarDays(laterDate, baseDate)).toBe(deltaDays);
        }
      ),
      { numRuns: 150 }
    );
  });

  it("always enforces 20 days valid vs 21 days expired on e-PHT boundary", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 60 }), (ageDays) => {
        const lot = buildBaselineExtractedLot({ ePhtAgeDays: ageDays });
        const compliance = evaluateCompliance(lot);
        if (ageDays <= REGULATORY_TIMING.ephtMaxValidityDays) {
          expect(compliance.ephtValid).toBe(true);
        } else {
          expect(compliance.ephtValid).toBe(false);
        }
      }),
      { numRuns: 61 }
    );
  });

  it("market eligibility is monotonic: lower OTC residue never makes a market less eligible", () => {
    fc.assert(
      fc.property(
        fc.float({ min: 0, max: 3000, noNaN: true, noDefaultInfinity: true }),
        fc.float({ min: 0, max: 3000, noNaN: true, noDefaultInfinity: true }),
        (a, b) => {
          const low = Math.min(a, b);
          const high = Math.max(a, b);
          const lotLow = buildBaselineExtractedLot({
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
                measuredUgKg: low,
                explicitlyPrinted: true,
                pageCitation: "Doc 04",
              },
            ],
          });
          const lotHigh = buildBaselineExtractedLot({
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
                measuredUgKg: high,
                explicitlyPrinted: true,
                pageCitation: "Doc 04",
              },
            ],
          });
          const compLow = evaluateCompliance(lotLow);
          const compHigh = evaluateCompliance(lotHigh);
          const highMap = new Map(Object.entries(compHigh.markets));
          const lowMap = new Map(Object.entries(compLow.markets));
          for (const m of ["USA", "EU", "Japan", "China"] as const) {
            if (highMap.get(m)?.status === "PASS") {
              expect(lowMap.get(m)?.status).toBe("PASS");
            }
          }
        }
      ),
      { numRuns: 100 }
    );
  });
});
