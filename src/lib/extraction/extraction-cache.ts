/** @module extraction-cache — Bounded SHA-256 LRU cache for deterministic/Gemini 3-tier dossier extractions (zero raw buffer retention). */
import { createHash } from "node:crypto";
import type { CanonicalAnalyteKey } from "@/lib/extraction/deterministic-parser";
import type {
  ExtractedDocBufferEntry,
  ThreeTierExtractionOutcome,
  Tier1ExtractedDoc,
} from "@/lib/extraction/pdf-text-tier1";
import type { ExtractedLotData } from "@/types/audit";

/** Maximum number of distinct SHA-256 dossier extraction snapshots retained in memory. */
export const MAX_EXTRACTION_CACHE_ENTRIES = 32;

interface CachedTier1Meta {
  extractedText: string;
  totalPages: number;
  isDigitalText: boolean;
}

interface CachedDossierSnapshot {
  extracted: ExtractedLotData;
  analytesMap: Record<CanonicalAnalyteKey, number>;
  tier1MetaByIdentity: Map<string, CachedTier1Meta>;
}

const extractionLruCache = new Map<string, CachedDossierSnapshot>();

function buildEntryIdentity(entry: ExtractedDocBufferEntry): string {
  const bufSha = createHash("sha256").update(entry.buffer).digest("hex");
  return `${entry.docType}:${entry.file.name}:${entry.buffer.length}:${bufSha}`;
}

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

/** Looks up a cached extraction result by SHA-256 key and refreshes its LRU recency order. */
export function getCachedExtractionOutcome(
  cacheKey: string,
  entries: ExtractedDocBufferEntry[]
): ThreeTierExtractionOutcome | undefined {
  const hit = extractionLruCache.get(cacheKey);
  if (!hit) return undefined;

  // Refresh LRU recency ordering on read
  extractionLruCache.delete(cacheKey);
  extractionLruCache.set(cacheKey, hit);

  const tier1Docs: Tier1ExtractedDoc[] = entries.map((entry) => {
    const meta = hit.tier1MetaByIdentity.get(buildEntryIdentity(entry)) ?? {
      extractedText: "",
      totalPages: 1,
      isDigitalText: false,
    };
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

/** Stores an extraction result under its SHA-256 key, evicting the oldest entry if full. */
export function setCachedExtractionOutcome(cacheKey: string, outcome: ThreeTierExtractionOutcome): void {
  if (extractionLruCache.has(cacheKey)) {
    extractionLruCache.delete(cacheKey);
  } else if (extractionLruCache.size >= MAX_EXTRACTION_CACHE_ENTRIES) {
    const oldestKey = extractionLruCache.keys().next().value;
    if (oldestKey !== undefined) {
      extractionLruCache.delete(oldestKey);
    }
  }

  const tier1MetaByIdentity = new Map<string, CachedTier1Meta>();
  for (const doc of outcome.tier1Docs) {
    tier1MetaByIdentity.set(buildEntryIdentity(doc), {
      extractedText: doc.extractedText,
      totalPages: doc.totalPages,
      isDigitalText: doc.isDigitalText,
    });
  }

  extractionLruCache.set(cacheKey, {
    extracted: structuredClone(outcome.extracted),
    analytesMap: { ...outcome.analytesMap },
    tier1MetaByIdentity,
  });
}
