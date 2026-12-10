import { describe, expect, it } from "vitest";
import {
  parseDocSlotFromFindingId,
  resolveFindingIdForProvenanceRow,
  resolveFindingIdForVerdictFinding,
  resolveFocusAgainstRegistry,
} from "@/lib/client/evidence-focus-state";
import { analyzePageText } from "@/lib/client/pdf-evidence-locator";
import type { AuditRunResult } from "@/types/audit";

function makeAuditFixture(): AuditRunResult {
  return {
    id: "focus-test-01",
    created_at: "2026-11-30T10:00:00Z",
    updated_at: "2026-11-30T10:00:00Z",
    created_by: "qm",
    updated_by: "qm",
    deleted_at: null,
    lotId: "LOT-IN-2026-0842",
    farmId: "MPEDA-AP-NLR-09214",
    timestamp: "30 Nov 2026",
    countriesSummary: "0 / 4 markets eligible",
    verdictStatus: "Blocked",
    verdictLabel: "EXPORT BLOCKED",
    tone: "crimson",
    header: "EXPORT BLOCKED",
    summary: "Banned residue",
    files: ["01.pdf", "02.pdf", "03.pdf", "04.pdf", "05.pdf"],
    extracted: {
      lotId: "LOT-IN-2026-0842",
      farmId: "MPEDA-AP-NLR-09214",
      pondNumber: "P-04",
      species: "Litopenaeus vannamei",
      gpsCoordinates: "",
      hatchery: "Coastal Pearl",
      stockingDate: "2026-08-05",
      inputsUsed: [
        {
          name: "Chloram-Vet Premix",
          applicationDate: "2026-11-24",
          applicationDateVerified: true,
          withdrawalDays: 999,
          sourceFile: "03.pdf",
          pageCitation: "p.1",
        },
      ],
      inputsAndDates: [],
      labAnalytesUgKg: [
        {
          key: "chloramphenicol",
          name: "Chloramphenicol",
          measuredUgKg: 0.22,
          explicitlyPrinted: true,
          pageCitation: "Doc 04",
        },
      ],
      ephtIssueDate: "2026-11-06",
      ephtIssueDateVerified: true,
      ePhtAgeDays: 24,
      samplingLeadDays: 26,
      harvestDate: "2026-11-30",
      tonnageMt: 4.85,
      labDataExtracted: true,
      documentClaims: [],
      pageCitations: [],
      extractionSource: "deterministic-parser",
    },
    steps: [],
    markets: [],
    preventedLossInrCr: 1.14,
    provenance: [
      {
        fieldKey: "doc04.chloramphenicol.valueUgKg",
        label: "Chloramphenicol residue",
        docSlot: 4,
        docName: "04.pdf",
        value: "0.22 ug/kg",
        rawSnippet: "Chloramphenicol 0.22 ug/kg",
        page: 1,
        source: "text-layer",
        agreement: "VERIFIED",
        decidesVerdict: true,
      },
    ],
  };
}

describe("click-to-evidence focus resolution and honest fallback state", () => {
  it("parses document slots cleanly from canonical finding IDs", () => {
    expect(parseDocSlotFromFindingId("1:pass:farm-id")).toBe(1);
    expect(parseDocSlotFromFindingId("4:violation:chloramphenicol")).toBe(4);
    expect(parseDocSlotFromFindingId("5:violation:cross-doc-mismatch")).toBe(5);
    expect(parseDocSlotFromFindingId("malformed")).toBe(4);
  });

  it("maps verdict findings and provenance rows to canonical finding IDs", () => {
    const audit = makeAuditFixture();
    expect(
      resolveFindingIdForVerdictFinding({
        title: "Banned Antibiotic Detected (Doc 04 Lab Report)",
        detail: "Chloramphenicol measured at 0.22 ug/kg",
        audit,
      })
    ).toBe("4:violation:chloramphenicol");

    expect(
      resolveFindingIdForVerdictFinding({
        title: "e-PHT Validity Expired",
        detail: "24 days exceeds 20-day limit",
        audit,
      })
    ).toBe("4:violation:epht-issue-date");

    expect(
      resolveFindingIdForVerdictFinding({
        title: "Withdrawal Window Short",
        detail: "Harvest delayed",
        audit,
      })
    ).toBe("3:info:chloram-vet-premix");

    expect(
      resolveFindingIdForVerdictFinding({
        title: "Cross-Document Mismatch",
        detail: "Pond conflict detected",
        audit,
      })
    ).toBe("5:violation:cross-doc-mismatch");

    expect(resolveFindingIdForProvenanceRow(audit.provenance![0]!, audit)).toBe(
      "4:violation:chloramphenicol"
    );
  });

  it("resolves located boxes, ignores stale nonces, and returns exact honest fallback announcements", () => {
    const boxesByFindingId = new Map([
      [
        "4:violation:chloramphenicol",
        {
          id: "4:violation:chloramphenicol@p1",
          findingId: "4:violation:chloramphenicol",
          docSlot: 4 as const,
          kind: "violation" as const,
          tone: "crimson" as const,
          label: "Chloramphenicol",
          value: "0.22 ug/kg",
          tagLabel: "CAP 0.22",
          pageNumber: 1,
          left: 100,
          top: 240,
          width: 40,
          height: 18,
          revealTop: 242,
          rects: [],
        },
      ],
    ]);

    const located = resolveFocusAgainstRegistry({
      target: {
        findingId: "4:violation:chloramphenicol",
        docSlot: 4,
        page: null,
        label: "Chloramphenicol",
        nonce: 2,
      },
      entry: {
        docSlot: 4,
        hasTextLayer: true,
        boxesByFindingId,
        unmatchedIds: new Set(),
      },
      activeNonce: 2,
    });
    expect(located).toEqual({
      kind: "located",
      page: 1,
      revealTop: 242,
      boxTop: 240,
      announcement: "Highlighted Chloramphenicol on Document 04, page 1",
    });

    // Stale async callback (nonce mismatch) returns null
    const stale = resolveFocusAgainstRegistry({
      target: {
        findingId: "4:violation:chloramphenicol",
        docSlot: 4,
        page: null,
        label: "Chloramphenicol",
        nonce: 1,
      },
      entry: { docSlot: 4, hasTextLayer: true, boxesByFindingId, unmatchedIds: new Set() },
      activeNonce: 2,
    });
    expect(stale).toBeNull();

    // Scanned PDF (!hasTextLayer) triggers honest unavailable announcement
    const scannedFallback = resolveFocusAgainstRegistry({
      target: {
        findingId: "4:violation:chloramphenicol",
        docSlot: 4,
        page: 1,
        label: "Chloramphenicol",
        nonce: 3,
      },
      entry: {
        docSlot: 4,
        hasTextLayer: false,
        boxesByFindingId: new Map(),
        unmatchedIds: new Set(["4:violation:chloramphenicol"]),
      },
      activeNonce: 3,
    });
    expect(scannedFallback).toEqual({
      kind: "unavailable",
      page: 1,
      announcement: "Exact coordinates unavailable for Chloramphenicol",
    });

    // Unmatched finding on digital PDF also fails safely
    const unmatchedFallback = resolveFocusAgainstRegistry({
      target: {
        findingId: "4:violation:missing",
        docSlot: 4,
        page: 2,
        label: "Missing item",
        nonce: 4,
      },
      entry: {
        docSlot: 4,
        hasTextLayer: true,
        boxesByFindingId,
        unmatchedIds: new Set(["4:violation:missing"]),
      },
      activeNonce: 4,
    });
    expect(unmatchedFallback).toEqual({
      kind: "unavailable",
      page: 2,
      announcement: "Exact coordinates unavailable for Missing item",
    });
  });

  it("verifies analyzePageText rejects empty and whitespace-only layers honestly", () => {
    expect(analyzePageText({ items: [] }).hasTextLayer).toBe(false);
    expect(analyzePageText({ items: [{ str: "  \t  " }] }).hasTextLayer).toBe(false);
    expect(analyzePageText({ items: [{ str: "Lot-01" }] }).hasTextLayer).toBe(true);
  });
});
