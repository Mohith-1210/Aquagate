import { describe, expect, it } from "vitest";
import { parseLotDossierDeterministic } from "@/lib/extraction/deterministic-parser";
import {
  buildDossierCacheKey,
  getCachedExtractionOutcome,
  MAX_EXTRACTION_CACHE_ENTRIES,
  setCachedExtractionOutcome,
} from "@/lib/extraction/extraction-cache";
import { extractAllDocsTier1Concurrent } from "@/lib/extraction/pdf-text-tier1";
import type { ExtractedLotData, MandatoryDocKey } from "@/types/audit";

function dummyEntry(docType: MandatoryDocKey, content: string) {
  const buf = Buffer.from(content, "utf8");
  return {
    file: new File([buf], `${docType}.txt`, { type: "text/plain" }),
    buffer: buf,
    mimeType: "text/plain",
    docType,
  };
}

function dummyOutcome(lotId: string, extractedText: string) {
  const det = parseLotDossierDeterministic([]);
  const extracted: ExtractedLotData = {
    ...det.extracted,
    lotId,
    farmId: "AP-NL-2026-001",
    hatchery: "AP-HATCH-1",
    species: "Litopenaeus vannamei",
    tonnageMt: 4.5,
    ephtIssueDate: "2026-11-21",
    harvestDate: "2026-11-28",
    ePhtAgeDays: 7,
    extractionSource: "deterministic-parser",
  };
  const entry = dummyEntry("caa_farm_id", extractedText);
  return {
    ok: true as const,
    extracted,
    analytesMap: det.analytesMap,
    tier1Docs: [{ ...entry, extractedText, totalPages: 1, isDigitalText: true }],
  };
}

describe("Bounded SHA-256 LRU extraction cache & Tier-1 Promise.allSettled extractor", () => {
  it("keys SHA-256 deterministically by buffer, slot, and API mode, refreshing LRU and evicting past 32 entries", () => {
    const a1 = [dummyEntry("caa_farm_id", "Pond A1 CAA registration text over thirty chars long")];
    const kDet = buildDossierCacheKey(a1, false);
    const kGemini = buildDossierCacheKey(a1, true);
    expect(kDet).not.toBe(kGemini);

    setCachedExtractionOutcome(kDet, dummyOutcome("LOT-KEEP", "kept"));
    for (let i = 0; i < MAX_EXTRACTION_CACHE_ENTRIES - 1; i++) {
      const e = [dummyEntry("hatchery_cert", `Seed batch ${i} text content over thirty bytes`)];
      setCachedExtractionOutcome(buildDossierCacheKey(e, false), dummyOutcome(`LOT-FILL-${i}`, `fill-${i}`));
    }

    // Touch kDet so it becomes MRU before adding an overflow entry
    expect(getCachedExtractionOutcome(kDet, a1)?.extracted.lotId).toBe("LOT-KEEP");

    const overflowEntry = [dummyEntry("harvest_slip", "Harvest batch overflow slip payload >= 30 bytes")];
    const kOverflow = buildDossierCacheKey(overflowEntry, false);
    setCachedExtractionOutcome(kOverflow, dummyOutcome("LOT-OVERFLOW", "overflow"));

    // LRU entry LOT-FILL-0 should be evicted, while refreshed LOT-KEEP stays cached
    const evictedKey = buildDossierCacheKey(
      [dummyEntry("hatchery_cert", "Seed batch 0 text content over thirty bytes")],
      false
    );
    expect(getCachedExtractionOutcome(evictedKey, a1)).toBeUndefined();
    expect(getCachedExtractionOutcome(kDet, a1)?.extracted.lotId).toBe("LOT-KEEP");

    // Reordered upload submissions must match per-file extracted text by identity, never by upload index
    const docA = dummyEntry("caa_farm_id", "CAA Farm Registration ID: AP-01");
    const docB = dummyEntry("harvest_slip", "Planned Harvest Date: 2026-12-01");
    const keyAB = buildDossierCacheKey([docA, docB], false);
    const outcomeAB = dummyOutcome("LOT-ORDER", "");
    outcomeAB.tier1Docs = [
      { ...docA, extractedText: "TEXT_OF_DOC_A", totalPages: 1, isDigitalText: true },
      { ...docB, extractedText: "TEXT_OF_DOC_B", totalPages: 2, isDigitalText: true },
    ];
    setCachedExtractionOutcome(keyAB, outcomeAB);

    const hitBA = getCachedExtractionOutcome(buildDossierCacheKey([docB, docA], false), [docB, docA]);
    expect(hitBA?.tier1Docs[0]?.extractedText).toBe("TEXT_OF_DOC_B");
    expect(hitBA?.tier1Docs[1]?.extractedText).toBe("TEXT_OF_DOC_A");
  });

  it("extractAllDocsTier1Concurrent handles valid text and corrupted PDF buffers cleanly without aborting siblings", async () => {
    const validText = dummyEntry("caa_farm_id", "CAA Farm Registration ID AP-NL-2026-0099 Validated Pond");
    const brokenPdfBuf = Buffer.from("%PDF-1.4\nbroken-stream-payload", "utf8");
    const brokenPdf = {
      file: new File([brokenPdfBuf], "broken.pdf", { type: "application/pdf" }),
      buffer: brokenPdfBuf,
      mimeType: "application/pdf",
      docType: "mpeda_epht" as const,
    };
    const results = await extractAllDocsTier1Concurrent([validText, brokenPdf]);
    expect(results).toHaveLength(2);
    expect(results[0]?.isDigitalText).toBe(true);
    expect(results[1]?.isDigitalText).toBe(false);
    expect(results[1]?.extractedText).toBe("");
  });
});
