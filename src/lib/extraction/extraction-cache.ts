/** @module extraction-cache — Bounded SHA-256 LRU cache for deterministic/Gemini 3-tier dossier extractions (zero raw buffer retention). */
import { createHash } from "node:crypto";
import type { CanonicalAnalyteKey } from "@/lib/extraction/deterministic-parser";
import type {
  ExtractedDocBufferEntry,
  ThreeTierExtractionOutcome,
  Tier1ExtractedDoc,
} from "@/lib/extraction/pdf-text-tier1";
import type { ExtractedLotData } from "@/types/audit";

export const MAX_EXTRACTION_CACHE_ENTRIES = 32;

export interface CachedDossierSnapshot {
  extracted: ExtractedLotData;
  analytesMap: Record<CanonicalAnalyteKey, number>;
  tier1Meta: Array<{
    extractedText: string;
    totalPages: number;
    isDigitalText: boolean;
  }>;
}

const extractionLruCache = new Map<string, CachedDossierSnapshot>();

/**
 * Computes a deterministic SHA-256 cache key across uploaded document bytes,
 * canonical doc slots, and Gemini API availability (never storing raw buffers).
 */
export function buildDossierCacheKey(entries: ExtractedDocBufferEntry[], hasApiKey: boolean): string {
  const digest = createHash("sha256");
  digest.update(hasApiKey ? "mode:gemini|" : "mode:det|");
  const sorted = [...entries].sort((a, b) =>
    `${a.docType}:${a.file.name}`.localeCompare(`${b.docType}:${b.file.name}`)
  );
  for (const entry of sorted) {
    digest.update(`${entry.docType}:${entry.buffer.length}:`);
    digest.update(entry.buffer);
    digest.update("|");
  }
  return digest.digest("hex");
}

export function getCachedExtractionOutcome(
  cacheKey: string,
  entries: ExtractedDocBufferEntry[]
): ThreeTierExtractionOutcome | undefined {
  const hit = extractionLruCache.get(cacheKey);
  if (!hit) return undefined;

  // Refresh LRU recency ordering on read
  extractionLruCache.delete(cacheKey);
  extractionLruCache.set(cacheKey, hit);

  const tier1Docs: Tier1ExtractedDoc[] = entries.map((entry, idx) => {
    const meta = hit.tier1Meta.at(idx) ?? { extractedText: "", totalPages: 1, isDigitalText: false };
    return {
      ...entry,
      extractedText: meta.extractedText,
      totalPages: meta.totalPages,
      isDigitalText: meta.isDigitalText,
    };
  });

  return {
    ok: true,
    extracted: structuredClone(hit.extracted),
    tier1Docs,
    analytesMap: { ...hit.analytesMap },
  };
}

export function setCachedExtractionOutcome(cacheKey: string, outcome: ThreeTierExtractionOutcome): void {
  if (extractionLruCache.has(cacheKey)) {
    extractionLruCache.delete(cacheKey);
  } else if (extractionLruCache.size >= MAX_EXTRACTION_CACHE_ENTRIES) {
    const oldestKey = extractionLruCache.keys().next().value;
    if (oldestKey !== undefined) {
      extractionLruCache.delete(oldestKey);
    }
  }

  extractionLruCache.set(cacheKey, {
    extracted: structuredClone(outcome.extracted),
    analytesMap: { ...outcome.analytesMap },
    tier1Meta: outcome.tier1Docs.map((doc) => ({
      extractedText: doc.extractedText,
      totalPages: doc.totalPages,
      isDigitalText: doc.isDigitalText,
    })),
  });
}
