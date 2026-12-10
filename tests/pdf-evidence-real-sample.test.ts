import fs from "node:fs";
import path from "node:path";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { computeItemUserSpaceMetrics, type PdfTextItemLike } from "@/lib/client/pdf-evidence-geometry";
import {
  analyzePageText,
  buildPageTextIndex,
  findOccurrences,
  occurrenceToRects,
  scoreOccurrence,
} from "@/lib/client/pdf-evidence-locator";
import { resolveEvidenceBoxesForDocument } from "@/lib/client/pdf-evidence-resolver";
import { buildEvidenceQueriesForDoc } from "@/lib/guidance/doc-highlight-queries";
import type { AuditRunResult } from "@/types/audit";

async function loadPdfPageGeometry(pdfRelativePath: string) {
  const bytes = fs.readFileSync(path.resolve(process.cwd(), pdfRelativePath));
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  try {
    const pdfDoc = await loadingTask.promise;
    const page = await pdfDoc.getPage(1);
    const viewport = page.getViewport({ scale: 1.4 });
    const textContent = await page.getTextContent({ includeMarkedContent: false });
    const items = textContent.items as Array<Record<string, unknown>>;
    page.cleanup();
    return { viewport, items, styles: textContent.styles };
  } finally {
    await loadingTask.destroy();
  }
}

function makeSampleBlockedAudit(): AuditRunResult {
  return {
    id: "real-sample-test",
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
      hatchery: "Coastal Pearl SHAPHARI Hatchery",
      stockingDate: "2026-08-05",
      inputsUsed: [],
      inputsAndDates: [],
      labAnalytesUgKg: [
        {
          key: "chloramphenicol",
          name: "Chloramphenicol",
          measuredUgKg: 0.22,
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
          measuredUgKg: 18.4,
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
  };
}

function getSourceItemViewportBbox(item: PdfTextItemLike, viewport: ReturnType<typeof Object>) {
  const m = computeItemUserSpaceMetrics(item);
  const p0 = viewport.convertToViewportPoint(m.tx, m.ty - 0.3 * m.fontHeight);
  const p1 = viewport.convertToViewportPoint(
    m.tx + m.ux * m.itemWidth,
    m.ty + m.uy * m.itemWidth + m.vy * m.fontHeight
  );
  return {
    left: Math.min(p0[0], p1[0]) - 2,
    right: Math.max(p0[0], p1[0]) + 2,
    top: Math.min(p0[1], p1[1]) - 2,
    bottom: Math.max(p0[1], p1[1]) + 2,
  };
}

describe("Real sample PDF evidence geometry integration via pdfjs-dist legacy", () => {
  it("locates Chloramphenicol 0.22 inside lot-01 and lot-07 at distinct coordinates inside item bounds", async () => {
    const audit = makeSampleBlockedAudit();
    const queries = buildEvidenceQueriesForDoc("mpeda_epht", audit);
    const capQuery = queries.find((q) => q.findingId === "4:violation:chloramphenicol");
    expect(capQuery).toBeDefined();

    const p01 = await loadPdfPageGeometry(
      "samples/lot-01-blocked-lot-in-2026-0842/04_MPEDA_ePHT_Lab_Report.pdf"
    );
    const p07 = await loadPdfPageGeometry(
      "samples/lot-07-alternate-layout-blocked/04_MPEDA_ePHT_Lab_Report.pdf"
    );

    expect(analyzePageText({ items: p01.items }).hasTextLayer).toBe(true);
    expect(analyzePageText({ items: p07.items }).hasTextLayer).toBe(true);

    const resolveSingle = (loaded: Awaited<ReturnType<typeof loadPdfPageGeometry>>) => {
      const vpLike = {
        width: loaded.viewport.width,
        height: loaded.viewport.height,
        scale: loaded.viewport.scale,
        convertToViewportPoint: (x: number, y: number) => loaded.viewport.convertToViewportPoint(x, y),
      };
      const index = buildPageTextIndex(loaded.items, loaded.styles);
      const occs = findOccurrences(index, capQuery!.needleVariants[0]!, { kind: "numeric" });
      const scored = occs.filter(
        (o) =>
          scoreOccurrence(o, {
            kind: "residue",
            contextLabel: capQuery!.contextLabel,
            contextAliases: capQuery!.contextAliases,
            excludeTerms: capQuery!.excludeTerms,
          }) !== null
      );
      expect(scored).toHaveLength(1);
      const occ = scored[0]!;
      const rects = occurrenceToRects(occ, loaded.items, vpLike);
      expect(rects.length).toBeGreaterThanOrEqual(1);
      const box = rects[0]!;
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.left + box.width).toBeLessThanOrEqual(vpLike.width + 0.1);
      expect(box.top + box.height).toBeLessThanOrEqual(vpLike.height + 0.1);

      const srcItem = loaded.items[occ.itemSpans[0]!.itemIndex] as unknown as PdfTextItemLike;
      const srcBox = getSourceItemViewportBbox(srcItem, loaded.viewport);
      const cx = box.left + box.width / 2;
      const cy = box.top + box.height / 2;
      expect(cx).toBeGreaterThanOrEqual(srcBox.left);
      expect(cx).toBeLessThanOrEqual(srcBox.right);
      expect(cy).toBeGreaterThanOrEqual(srcBox.top);
      expect(cy).toBeLessThanOrEqual(srcBox.bottom);
      return box;
    };

    const box01 = resolveSingle(p01);
    const box07 = resolveSingle(p07);

    // lot-07 places residue panel in the lower half of a landscape page vs upper half of lot-01 portrait
    expect(box07.top).toBeGreaterThan(box01.top + 100);

    // Also verify rotated /Rotate 90 Doc 02 resolves cleanly inside rotated viewport bounds
    const p07Rot = await loadPdfPageGeometry(
      "samples/lot-07-alternate-layout-blocked/02_Hatchery_Seed_Cert.pdf"
    );
    const rotVp = {
      width: p07Rot.viewport.width,
      height: p07Rot.viewport.height,
      scale: p07Rot.viewport.scale,
      convertToViewportPoint: (x: number, y: number) => p07Rot.viewport.convertToViewportPoint(x, y),
    };
    const res02 = resolveEvidenceBoxesForDocument({
      pages: [
        {
          pageNumber: 1,
          viewport: rotVp,
          items: p07Rot.items,
          styles: p07Rot.styles,
          index: buildPageTextIndex(p07Rot.items, p07Rot.styles),
          hasTextLayer: true,
        },
      ],
      queries: buildEvidenceQueriesForDoc("hatchery_cert", audit),
    });
    expect(res02.boxes.length).toBeGreaterThan(0);
    for (const b of res02.boxes) {
      expect(b.left).toBeGreaterThanOrEqual(0);
      expect(b.top).toBeGreaterThanOrEqual(0);
      expect(b.left + b.width).toBeLessThanOrEqual(rotVp.width + 0.5);
      expect(b.top + b.height).toBeLessThanOrEqual(rotVp.height + 0.5);
    }
  });
});
