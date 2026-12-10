import { describe, expect, it } from "vitest";
import {
  analyzePageText,
  buildPageTextIndex,
  findOccurrences,
  MAX_PAGE_INDEX_CHARS,
  normalizeMatchText,
  occurrenceToRects,
  placePills,
  scoreOccurrence,
  type PdfTextItemLike,
  type PdfViewportLike,
} from "@/lib/client/pdf-evidence-locator";
import { buildEvidenceQueriesForDoc } from "@/lib/guidance/doc-highlight-queries";

function makeIdentityViewport(width = 600, height = 800, scale = 1): PdfViewportLike {
  return {
    width: width * scale,
    height: height * scale,
    scale,
    convertToViewportPoint: (x: number, y: number) => [x * scale, (height - y) * scale],
  };
}

function makeRotated90Viewport(pageWidth = 600, pageHeight = 800, scale = 1): PdfViewportLike {
  // Simulates /Rotate 90 clockwise rotation mapping PDF user-space (x, y) to canvas (pageHeight - y, x) or (y, x)
  return {
    width: pageHeight * scale,
    height: pageWidth * scale,
    scale,
    convertToViewportPoint: (x: number, y: number) => [y * scale, x * scale],
  };
}

function makeViewBoxOffsetViewport(viewBoxOriginX = 20, viewBoxOriginY = 30): PdfViewportLike {
  const height = 800;
  return {
    width: 600,
    height,
    scale: 1,
    convertToViewportPoint: (x: number, y: number) => [x - viewBoxOriginX, height - (y - viewBoxOriginY)],
  };
}

describe("pdf-evidence-locator pure geometry, indexing, scoring, and pill placement", () => {
  it("normalizes ligatures, zero-width/bidi controls, and micro/mu characters", () => {
    expect(normalizeMatchText("\uFB01le \u200BChlo\u202Eramphenicol 0.22 \u00B5g/kg \u03BCg/kg")).toBe(
      "file chloramphenicol 0.22 ug/kg ug/kg"
    );
  });

  it("analyzes empty and whitespace-only pages vs real vector text layers", () => {
    expect(analyzePageText({ items: [] }).hasTextLayer).toBe(false);
    expect(
      analyzePageText({ items: [{ str: "   \n  " }, { type: "beginMarkedContent" }] }).hasTextLayer
    ).toBe(false);
    expect(analyzePageText({ items: [{ str: "Chloramphenicol" }] })).toEqual({
      hasTextLayer: true,
      nonWhitespaceItems: 1,
      totalCharacters: 15,
    });
  });

  it("rejoins split numeric tokens ('0.' + '22'), inserts spaces on gaps/EOL, skips whitespace, and bounds index size", () => {
    const items: PdfTextItemLike[] = [
      { str: "Chloramphenicol", transform: [10, 0, 0, 10, 40, 700], width: 75, height: 10 },
      { str: "0.", transform: [10, 0, 0, 10, 130, 700], width: 8, height: 10 },
      { str: "22", transform: [10, 0, 0, 10, 138, 700], width: 11, height: 10, hasEOL: true },
      { str: "   ", transform: [10, 0, 0, 10, 0, 0], width: 0, height: 0 },
      { str: "ug/kg", transform: [10, 0, 0, 10, 40, 680], width: 25, height: 10 },
    ];
    const index = buildPageTextIndex(items);
    expect(index.normText).toBe("chloramphenicol 0.22 ug/kg");
    expect(index.truncated).toBe(false);

    const hits = findOccurrences(index, "0.22", { kind: "numeric" });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.itemSpans).toHaveLength(2);

    // Oversized text caps cleanly at MAX_PAGE_INDEX_CHARS
    const huge = "A".repeat(MAX_PAGE_INDEX_CHARS + 50);
    const capped = buildPageTextIndex([
      { str: huge, transform: [10, 0, 0, 10, 10, 10], width: 100, height: 10 },
    ]);
    expect(capped.truncated).toBe(true);
    expect(capped.normText.length).toBe(MAX_PAGE_INDEX_CHARS);
  });

  it("enforces strict numeric and ID token boundaries and caps occurrences at 3", () => {
    const items: PdfTextItemLike[] = [
      {
        str: "10.223 vs 0.22 vs 1.50 vs 0.22 vs 0.22 vs 0.22 vs P-040 vs P-04 vs P04",
        transform: [10, 0, 0, 10, 20, 700],
        width: 400,
        height: 10,
      },
    ];
    const index = buildPageTextIndex(items);

    const numHits = findOccurrences(index, "0.22", { kind: "numeric" });
    expect(numHits).toHaveLength(3);
    expect(findOccurrences(index, "22", { kind: "numeric" })).toHaveLength(0);
    expect(findOccurrences(index, "50", { kind: "numeric" })).toHaveLength(0);

    const idHits = findOccurrences(index, "P-04", { kind: "id" });
    expect(idHits).toHaveLength(1);
    expect(idHits[0]?.matchedText).toBe("p-04");
  });

  it("matches whitespace-insensitively across line breaks and scores row/label context strictly", () => {
    const items: PdfTextItemLike[] = [
      { str: "Nitrate", transform: [10, 0, 0, 10, 40, 740], width: 35, height: 10 },
      { str: "0.22", transform: [10, 0, 0, 10, 150, 740], width: 20, height: 10, hasEOL: true },
      { str: "Chloramphenicol", transform: [10, 0, 0, 10, 40, 710], width: 70, height: 10 },
      { str: "0.22  ug/kg", transform: [10, 0, 0, 10, 150, 708], width: 55, height: 10, hasEOL: true },
      { str: "Farm ID:", transform: [10, 0, 0, 10, 40, 680], width: 40, height: 10, hasEOL: true },
      { str: "MPEDA-AP-01", transform: [10, 0, 0, 10, 40, 666], width: 70, height: 10 },
    ];
    const index = buildPageTextIndex(items);
    const numHits = findOccurrences(index, "0.22 ug/kg", { kind: "numeric" });
    expect(numHits).toHaveLength(1);
    expect(scoreOccurrence(numHits[0]!, { kind: "residue", contextLabel: "Chloramphenicol" })).not.toBeNull();

    const bareHits = findOccurrences(index, "0.22", { kind: "numeric" });
    expect(bareHits).toHaveLength(2);
    // Row 1 ("Nitrate 0.22") must be REJECTED when searching Chloramphenicol
    expect(scoreOccurrence(bareHits[0]!, { kind: "residue", contextLabel: "Chloramphenicol" })).toBeNull();
    // Row 2 ("Chloramphenicol 0.22") within 0.6 * lineHeight (|710 - 708| = 2 <= 6) wins!
    expect(
      scoreOccurrence(bareHits[1]!, { kind: "residue", contextLabel: "Chloramphenicol" })
    ).toBeGreaterThan(90);

    // ID preceded on previous line by "Farm ID:" receives label bonus
    const idHits = findOccurrences(index, "MPEDA-AP-01", { kind: "id" });
    expect(idHits).toHaveLength(1);
    expect(scoreOccurrence(idHits[0]!, { kind: "id", contextLabel: "Farm ID" })).toBeGreaterThan(50);
  });

  it("projects rects accurately across identity, scale 1.5, rotated 90, offset viewBox, partial widths, and wrapped lines", () => {
    const items: PdfTextItemLike[] = [
      { str: "Alpha 0.22 Omega", transform: [10, 0, 0, 10, 100, 500], width: 100, height: 10, hasEOL: true },
      { str: "Wrapped", transform: [10, 0, 0, 10, 100, 480], width: 40, height: 10, hasEOL: true },
      { str: "Line", transform: [10, 0, 0, 10, 100, 465], width: 25, height: 10 },
    ];
    const index = buildPageTextIndex(items);
    const hit = findOccurrences(index, "0.22", { kind: "numeric" })[0]!;
    // Fake fixed-width measurer (10px per char -> "Alpha "=60, "Alpha 0.22"=100, full=160)
    const measure = (txt: string) => txt.length * 10;

    // 1) Identity viewport: expected start = 100 + (60/160)*100 = 137.5, end = 100 + (100/160)*100 = 162.5
    const rectId = occurrenceToRects(hit, items, makeIdentityViewport(600, 800, 1), measure)[0]!;
    expect(rectId.left).toBeCloseTo(137.5 - 2, 1);
    expect(rectId.width).toBeCloseTo(25 + 4, 1);
    expect(rectId.revealTop).toBeCloseTo(800 - (500 + 8.8), 1);

    // 2) Scaled 1.5x viewport
    const rectScaled = occurrenceToRects(hit, items, makeIdentityViewport(600, 800, 1.5), measure)[0]!;
    expect(rectScaled.left).toBeCloseTo(137.5 * 1.5 - 2, 1);
    expect(rectScaled.width).toBeCloseTo(25 * 1.5 + 4, 1);

    // 3) Rotated 90deg viewport: PDF (137.5, 500) -> canvas (500, 137.5)
    const rectRot90 = occurrenceToRects(hit, items, makeRotated90Viewport(600, 800, 1), measure)[0]!;
    expect(rectRot90.top).toBeCloseTo(137.5 - 2, 1);
    expect(rectRot90.height).toBeCloseTo(25 + 4, 1);

    // 4) Non-zero viewBox origin (20, 30)
    const rectVb = occurrenceToRects(hit, items, makeViewBoxOffsetViewport(20, 30), measure)[0]!;
    expect(rectVb.left).toBeCloseTo(137.5 - 20 - 2, 1);

    // 5) Wrapped multi-line match keeps separate rects per line
    const wrappedHit = findOccurrences(index, "Wrapped Line")[0]!;
    const wrappedRects = occurrenceToRects(wrappedHit, items, makeIdentityViewport());
    expect(wrappedRects).toHaveLength(2);
  });

  it("places pills inside canvas bounds without overlapping boxes or prior pills and collapses crowded pills", () => {
    const boxes = [
      { id: "b1", left: 20, top: 80, width: 80, height: 18 },
      { id: "b2", left: 20, top: 85, width: 80, height: 18 },
      { id: "b3", left: 20, top: 90, width: 80, height: 18 },
      { id: "b4", left: 20, top: 95, width: 80, height: 18 },
    ];
    const sizes = new Map(boxes.map((b) => [b.id, { width: 240, height: 36 }]));
    const placed = placePills(boxes, sizes, { width: 320, height: 160 });

    expect(placed).toHaveLength(4);
    for (const p of placed) {
      expect(p.left).toBeGreaterThanOrEqual(8);
      expect(p.top).toBeGreaterThanOrEqual(8);
      expect(p.left + p.width).toBeLessThanOrEqual(312);
      expect(p.top + p.height).toBeLessThanOrEqual(152);
    }
    expect(placed.some((p) => p.collapsed)).toBe(true);
  });

  it("rejects leading-decimal/signed partial numeric hits, partial substring labels, and preserves same-line LOQ readings", () => {
    const items: PdfTextItemLike[] = [
      {
        str: "Lead: .5 mg/kg | Delta: -5 mg/kg | Pure: 5 mg/kg",
        transform: [10, 0, 0, 10, 20, 740],
        width: 260,
        height: 10,
        hasEOL: true,
      },
      {
        str: "Oxytetracycline 14.0 ug/kg",
        transform: [10, 0, 0, 10, 20, 710],
        width: 150,
        height: 10,
        hasEOL: true,
      },
      {
        str: "Chloramphenicol 0.22 ug/kg (LOQ 0.10 ug/kg)",
        transform: [10, 0, 0, 10, 20, 680],
        width: 230,
        height: 10,
      },
    ];
    const index = buildPageTextIndex(items);

    const hits = findOccurrences(index, "5 mg/kg", { kind: "numeric" });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.precedingSameLineText).toContain("pure:");

    const otcHits = findOccurrences(index, "14.0", { kind: "numeric" });
    expect(scoreOccurrence(otcHits[0]!, { kind: "residue", contextLabel: "Tetracycline" })).toBeNull();
    expect(
      scoreOccurrence(otcHits[0]!, { kind: "residue", contextLabel: "Oxytetracycline" })
    ).toBeGreaterThan(90);

    const capHits = findOccurrences(index, "0.22", { kind: "numeric" });
    expect(
      scoreOccurrence(capHits[0]!, {
        kind: "residue",
        contextLabel: "Chloramphenicol",
        excludeTerms: ["loq", "limit", "mrl", "rpa"],
      })
    ).toBeGreaterThan(90);
    const loqHits = findOccurrences(index, "0.10", { kind: "numeric" });
    expect(
      scoreOccurrence(loqHits[0]!, {
        kind: "residue",
        contextLabel: "Chloramphenicol",
        excludeTerms: ["loq", "limit", "mrl", "rpa"],
      })
    ).toBeNull();
  });

  it("builds audit-derived needle variants without hardcoded generic fallback search strings", () => {
    const queries = buildEvidenceQueriesForDoc("caa_farm_id", null);
    expect(queries).toEqual([]);
  });
});
