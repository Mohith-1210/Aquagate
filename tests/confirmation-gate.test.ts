import { describe, expect, it } from "vitest";
import { evaluateCompliance } from "@/lib/compliance/compliance-engine";
import {
  areAllRequiredConfirmationsChecked,
  getRequiredConfirmations,
  requiresManualConfirmation,
} from "@/lib/compliance/confirmation-gate";
import { evaluateIntegrityAndVerdict } from "@/lib/compliance/integrity-engine";
import { parseLotDossierDeterministic } from "@/lib/extraction/deterministic-parser";
import { buildAuditRunResult } from "@/lib/report/audit-trace-builder";
import { buildAuditPdfDocument } from "@/lib/report/report-pdf";
import { StoredAuditRecordSchema } from "@/lib/security/schemas";
import type { FieldProvenance, QaVisualConfirmation } from "@/types/audit";
import { buildBaselineExtractedLot } from "./fixtures/audit-fixtures";

function makeRow(overrides: Partial<FieldProvenance> = {}): FieldProvenance {
  return {
    fieldKey: "doc04.chloramphenicol.valueUgKg",
    label: "Chloramphenicol residue",
    docSlot: 4,
    docName: "04_MPEDA_ePHT_Lab_Report.pdf",
    value: "0.22 ug/kg (LC-MS/MS)",
    rawSnippet: "Chloramphenicol (LC-MS/MS): 0.22 ug/kg",
    page: 1,
    source: "text-layer",
    agreement: "VERIFIED",
    decidesVerdict: true,
    ...overrides,
  };
}

describe("confirmation-gate", () => {
  it("never triggers gate for VERIFIED or SINGLE_SOURCE rows with a valid page", () => {
    const verified = makeRow({ agreement: "VERIFIED", page: 1 });
    const singleSource = makeRow({ agreement: "SINGLE_SOURCE", page: 1 });
    const nonDecidingConflict = makeRow({ agreement: "CONFLICT", decidesVerdict: false, page: null });

    expect(requiresManualConfirmation(verified)).toBe(false);
    expect(requiresManualConfirmation(singleSource)).toBe(false);
    expect(requiresManualConfirmation(nonDecidingConflict)).toBe(false);
    expect(getRequiredConfirmations([verified, singleSource, nonDecidingConflict])).toHaveLength(0);
  });

  it("triggers gate on CONFLICT, OCR_ONLY, or page === null when decidesVerdict is true", () => {
    const conflict = makeRow({ fieldKey: "doc04.chloramphenicol.valueUgKg", agreement: "CONFLICT" });
    const ocrOnly = makeRow({ fieldKey: "doc04.epht.issueDate", agreement: "OCR_ONLY", source: "ocr" });
    const unlocated = makeRow({ fieldKey: "doc05.harvestDate", agreement: "VERIFIED", page: null });

    const required = getRequiredConfirmations([conflict, ocrOnly, unlocated]);
    expect(required.map((r) => r.fieldKey)).toEqual([
      "doc04.chloramphenicol.valueUgKg",
      "doc04.epht.issueDate",
      "doc05.harvestDate",
    ]);
  });

  it("clears gate only when every required row has been explicitly confirmed", () => {
    const required = [
      makeRow({ fieldKey: "doc04.chloramphenicol.valueUgKg", agreement: "CONFLICT" }),
      makeRow({ fieldKey: "doc04.epht.issueDate", agreement: "OCR_ONLY" }),
    ];

    const partial: QaVisualConfirmation[] = [
      {
        fieldKey: "doc04.chloramphenicol.valueUgKg",
        value: "0.22 ug/kg",
        docSlot: 4,
        page: 1,
        confirmedAt: "2026-12-06T10:00:00.000Z",
      },
    ];
    expect(areAllRequiredConfirmationsChecked(required, [])).toBe(false);
    expect(areAllRequiredConfirmationsChecked(required, partial)).toBe(false);

    const complete: QaVisualConfirmation[] = [
      ...partial,
      {
        fieldKey: "doc04.epht.issueDate",
        value: "2026-11-22",
        docSlot: 4,
        page: 1,
        confirmedAt: "2026-12-06T10:01:00.000Z",
      },
    ];
    expect(areAllRequiredConfirmationsChecked(required, complete)).toBe(true);
  });

  it("validates 200-char treatment names in history schema and paginates large confirmation lists in PDF", async () => {
    const longTreatment = "T".repeat(200);
    const extracted = buildBaselineExtractedLot();
    const compliance = evaluateCompliance(extracted);
    const integrity = evaluateIntegrityAndVerdict(extracted, compliance);
    const audit = buildAuditRunResult({
      extracted,
      analytesMap: parseLotDossierDeterministic([]).analytesMap,
      classifiedEntries: [],
      filesUsed: [
        "01_CAA_Farm_ID.pdf",
        "02_Hatchery_Seed_Cert.pdf",
        "03_Farm_Input_Medicine_Log.pdf",
        "04_MPEDA_ePHT_Lab_Report.pdf",
        "05_Harvest_Batch_Slip.pdf",
      ],
      compliance,
      integrity,
      fdaStatus: {
        source: "local-fallback-cache",
        sourceLabel: "Offline",
        checkedAt: "2026-12-06T10:00:00Z",
        activeAlerts: [],
        recentRefusals: [],
      },
    });
    const record = {
      ...audit,
      provenance: [
        makeRow({
          fieldKey: "doc03.treatment[0].drug",
          label: `Farm Input 1: ${longTreatment}`,
          docSlot: 3,
          value: `${longTreatment} | Applied: 2026-11-18 | 14d withdrawal`,
          agreement: "VERIFIED",
        }),
      ],
    };
    const parsed = StoredAuditRecordSchema.safeParse(record);
    expect(parsed.success).toBe(true);

    const manyConfirmations: QaVisualConfirmation[] = Array.from({ length: 42 }, (_, idx) => ({
      fieldKey: `doc04.field_${idx}.valueUgKg`,
      value: `${idx}.00 ug/kg (LC-MS/MS)`,
      docSlot: 4 as const,
      page: 1,
      confirmedAt: "2026-12-06T10:00:00.000Z",
    }));
    const doc = await buildAuditPdfDocument(audit, {
      reviewerName: "Dr. R. Nair",
      attested: true,
      attestedAt: "2026-12-06",
      visualConfirmations: manyConfirmations,
    });
    expect(doc.getNumberOfPages()).toBeGreaterThanOrEqual(2);
  });
});
