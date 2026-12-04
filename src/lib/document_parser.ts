import { inflateSync } from "node:zlib";
import type { ClassifiedDocType, ClassifyFileResult, MandatoryDocKey } from "@/types/audit";

export interface MandatoryDocSpec {
  num: string;
  key: MandatoryDocKey;
  title: string;
  shortLabel: string;
  detail: string;
}

export const MANDATORY_DOCS: MandatoryDocSpec[] = [
  {
    num: "01",
    key: "caa_farm_id",
    title: "1. CAA Farm ID Certificate",
    shortLabel: "CAA Farm ID Certificate",
    detail: "Coastal Aquaculture Authority registration number, farm GPS coordinates, and pond unit ID.",
  },
  {
    num: "02",
    key: "hatchery_cert",
    title: "2. Hatchery Seed Certificate",
    shortLabel: "Hatchery Seed Certificate",
    detail: "CAA / SHAPHARI approved hatchery source code, SPF post-larvae batch, and stocking date.",
  },
  {
    num: "03",
    key: "input_log",
    title: "3. Farm Input & Medicine Log",
    shortLabel: "Farm Input & Medicine Log",
    detail: "Complete culture-cycle record of feeds, probiotics, and any veterinary drugs with cessation dates.",
  },
  {
    num: "04",
    key: "mpeda_epht",
    title: "4. MPEDA e-PHT Lab Test Report",
    shortLabel: "MPEDA e-PHT Lab Test Report",
    detail: "ELISA / LC-MS/MS residue measurements (µg/kg) verified within the mandatory 20-day validity window.",
  },
  {
    num: "05",
    key: "harvest_slip",
    title: "5. Harvest Batch Slip",
    shortLabel: "Harvest Batch Slip",
    detail: "Planned harvest date, estimated biomass tonnage, lot number, and target export destination markets.",
  },
];

export const MANDATORY_DOC_KEYS: MandatoryDocKey[] = MANDATORY_DOCS.map((d) => d.key);

/**
 * Extracts readable text from plain text, PDFs (including FlateDecode compressed streams),
 * or metadata headers without external binary dependencies.
 */
export function extractReadableTextFromBuffer(buf: Buffer, mimeType: string): string {
  if (!buf || buf.length === 0) return "";

  const isPdf = mimeType.includes("pdf") || buf.subarray(0, 5).toString("latin1") === "%PDF-";
  if (!isPdf) {
    // Plain text or image bytes (images mostly yield empty/non-prose unless EXIF/XMP text exists)
    if (mimeType.startsWith("text/") || mimeType === "application/json") {
      return buf.toString("utf8");
    }
    // Extract printable ASCII runs >= 5 chars (useful for XMP/PNG tEXt chunks)
    const asciiRuns = buf.toString("latin1").match(/[A-Za-z0-9][A-Za-z0-9\s.,:/_-]{4,}/g) ?? [];
    return asciiRuns.slice(0, 120).join(" ");
  }

  const rawLatin = buf.toString("latin1");
  const chunks: string[] = [];

  // Extract literal PDF strings in raw text blocks
  const extractPdfLiterals = (source: string): string[] => {
    const out: string[] = [];
    const literalRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")/g;
    let match: RegExpExecArray | null;
    while ((match = literalRegex.exec(source)) !== null) {
      const cleaned = match[1]
        .replace(/\\n/g, " ")
        .replace(/\\r/g, " ")
        .replace(/\\t/g, " ")
        .replace(/\\\(/g, "(")
        .replace(/\\\)/g, ")")
        .replace(/\\\\/g, "\\");
      if (cleaned.trim()) out.push(cleaned);
    }
    // Also support TJ arrays: [(abc) -12 (def)] TJ
    const tjArrayRegex = /\[([^\]]+)\]\s*TJ/g;
    while ((match = tjArrayRegex.exec(source)) !== null) {
      const inner = match[1].match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g);
      if (inner) {
        out.push(
          inner
            .map((part) => part.slice(1, -1).replace(/\\\(/g, "(").replace(/\\\)/g, ")"))
            .join("")
        );
      }
    }
    return out;
  };

  chunks.push(...extractPdfLiterals(rawLatin));

  // Decompress FlateDecode streams inside PDF
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let streamMatch: RegExpExecArray | null;
  while ((streamMatch = streamRegex.exec(rawLatin)) !== null) {
    const streamStr = streamMatch[1];
    const streamBuf = Buffer.from(streamStr, "latin1");
    try {
      const inflated = inflateSync(streamBuf).toString("latin1");
      chunks.push(...extractPdfLiterals(inflated));
    } catch {
      // Not a zlib stream or truncated — check raw printable text fallback
      if (/BT[\s\S]*ET/.test(streamStr)) {
        chunks.push(...extractPdfLiterals(streamStr));
      }
    }
  }

  if (chunks.length > 0) {
    return chunks.join(" ").replace(/\s+/g, " ").trim();
  }

  // Fallback printable ASCII runs for non-standard PDFs
  const runs = rawLatin.match(/[A-Za-z0-9][A-Za-z0-9\s.,:/°_-]{5,}/g) ?? [];
  return runs.join(" ").slice(0, 8000);
}

interface WeightedSignal {
  pattern: RegExp;
  weight: number;
  tag: string;
}

const WEIGHTED_CLASSIFICATION_RULES: Array<{
  key: MandatoryDocKey;
  label: string;
  signals: WeightedSignal[];
}> = [
  {
    key: "input_log",
    label: "Farm Input & Medicine Log",
    signals: [
      { pattern: /\binputs?\b/i, weight: 5, tag: "input" },
      { pattern: /\bmedicines?\b/i, weight: 5, tag: "medicine" },
      { pattern: /\bfeeds?\b/i, weight: 5, tag: "feed" },
      { pattern: /\bprobiotics?\b/i, weight: 5, tag: "probiotic" },
      { pattern: /\btreatments?\b/i, weight: 5, tag: "treatment" },
      { pattern: /\bdosage\b/i, weight: 5, tag: "dosage" },
      { pattern: /culture[\s_-]*record/i, weight: 5, tag: "culture record" },
      { pattern: /\bregister\b/i, weight: 5, tag: "register" },
      { pattern: /\bfcr\b/i, weight: 5, tag: "fcr" },
      { pattern: /water[\s_-]*quality/i, weight: 5, tag: "water quality" },
      { pattern: /withdrawal[\s_-]*(?:period|days|date)/i, weight: 3, tag: "withdrawal" },
      { pattern: /oxytetracycline|florfenicol|sulfadimethoxine/i, weight: 2, tag: "vet drug" },
    ],
  },
  {
    key: "mpeda_epht",
    label: "MPEDA e-PHT Lab Test Report",
    signals: [
      { pattern: /pre[\s_-]*harvest[\s_-]*test/i, weight: 5, tag: "pre-harvest test" },
      { pattern: /e[\s_-]*pht/i, weight: 5, tag: "e-pht" },
      { pattern: /\bepht\b/i, weight: 5, tag: "epht" },
      { pattern: /\bphtc\b/i, weight: 5, tag: "phtc" },
      { pattern: /lc[\s_-]*ms/i, weight: 5, tag: "lc-ms" },
      { pattern: /\belisa\b/i, weight: 5, tag: "elisa" },
      { pattern: /chloramphenicol/i, weight: 5, tag: "chloramphenicol" },
      { pattern: /\banalyte/i, weight: 5, tag: "analyte" },
      { pattern: /ug\/kg/i, weight: 5, tag: "ug/kg" },
      { pattern: /µg\/kg/i, weight: 5, tag: "µg/kg" },
      { pattern: /\bresidue/i, weight: 5, tag: "residue" },
      { pattern: /lab[\s_-]*report/i, weight: 5, tag: "lab report" },
      { pattern: /\bnabl\b/i, weight: 5, tag: "nabl" },
    ],
  },
  {
    key: "hatchery_cert",
    label: "Hatchery Seed Certificate",
    signals: [
      { pattern: /\bhatchery\b/i, weight: 5, tag: "hatchery" },
      { pattern: /\bseed\b/i, weight: 5, tag: "seed" },
      { pattern: /post[\s_-]*larvae/i, weight: 5, tag: "post-larvae" },
      { pattern: /pl[\s_-]*12\b/i, weight: 5, tag: "pl-12" },
      { pattern: /\bbroodstock\b/i, weight: 5, tag: "broodstock" },
      { pattern: /\bspf\b/i, weight: 5, tag: "spf" },
      { pattern: /\bpcr\b/i, weight: 5, tag: "pcr" },
      { pattern: /\bwssv\b/i, weight: 5, tag: "wssv" },
      { pattern: /\behp\b/i, weight: 5, tag: "ehp" },
      { pattern: /\bstocking\b/i, weight: 5, tag: "stocking" },
    ],
  },
  {
    key: "harvest_slip",
    label: "Harvest Batch Slip",
    signals: [
      { pattern: /\bharvest\b/i, weight: 5, tag: "harvest" },
      { pattern: /batch[\s_-]*slip/i, weight: 5, tag: "batch slip" },
      { pattern: /batch[\s_-]*lot/i, weight: 5, tag: "batch lot" },
      { pattern: /\bbiomass\b/i, weight: 5, tag: "biomass" },
      { pattern: /\bintimation\b/i, weight: 5, tag: "intimation" },
      { pattern: /\breefer\b/i, weight: 5, tag: "reefer" },
      { pattern: /\bdispatch\b/i, weight: 5, tag: "dispatch" },
      { pattern: /\babw\b/i, weight: 5, tag: "abw" },
      { pattern: /planned[\s_-]*harvest/i, weight: 5, tag: "planned harvest" },
    ],
  },
  {
    key: "caa_farm_id",
    label: "CAA Farm ID Certificate",
    signals: [
      { pattern: /certificate[\s_-]*of[\s_-]*registration/i, weight: 5, tag: "certificate of registration" },
      { pattern: /form[\s_-]*-[\s_-]*iv\b/i, weight: 5, tag: "form - iv" },
      { pattern: /form[\s_-]*iv\b/i, weight: 5, tag: "form-iv" },
      { pattern: /water[\s_-]*spread[\s_-]*area/i, weight: 5, tag: "water spread area" },
      { pattern: /statutory[\s_-]*conditions[\s_-]*of[\s_-]*registration/i, weight: 5, tag: "statutory conditions of registration" },
      { pattern: /farm[\s_-]*id[\s_-]*certificate/i, weight: 5, tag: "farm_id_certificate" },
      { pattern: /caa[\s_-]*farm[\s_-]*id[\s_-]*certificate/i, weight: 5, tag: "caa_farm_id_certificate" },
      { pattern: /\bcaa_farm_id\b/i, weight: 5, tag: "caa_farm_id" },
      { pattern: /coastal[\s_-]+aquaculture[\s_-]+authority/i, weight: 2, tag: "coastal aquaculture authority" },
      { pattern: /gps[\s_-]*coordinates/i, weight: 2, tag: "gps coordinates" },
    ],
  },
];

export function classifyDocumentByContentAndName(
  fileName: string,
  textContent: string
): ClassifyFileResult {
  // Normalize underscores/hyphens to spaces in filename copy so word boundaries match cleanly
  const normalizedName = fileName.replace(/[_-]+/g, " ");
  const corpus = `${normalizedName}\n${textContent.trim()}`;

  const scored = WEIGHTED_CLASSIFICATION_RULES.map((rule) => {
    let score = 0;
    const matchedTags: string[] = [];
    for (const sig of rule.signals) {
      if (sig.pattern.test(corpus)) {
        score += sig.weight;
        matchedTags.push(sig.tag);
      }
    }
    return { rule, score, matchedTags };
  }).sort((a, b) => b.score - a.score);

  const top = scored[0];
  if (!top || top.score < 3) {
    return {
      fileName,
      docType: "unrecognized",
      confidence: "low",
      reason: "Unrecognized document — please upload one of the 5 required pre-harvest records.",
      method: "content-keyword-fallback",
    };
  }

  return {
    fileName,
    docType: top.rule.key,
    confidence: top.score >= 10 ? "high" : top.score >= 5 ? "medium" : "low",
    reason: `Matched ${top.rule.label} (${top.matchedTags.slice(0, 3).join(", ")})`,
    method: "content-keyword-fallback",
  };
}

export function isValidMandatoryDocKey(val: unknown): val is ClassifiedDocType {
  return (
    val === "caa_farm_id" ||
    val === "hatchery_cert" ||
    val === "input_log" ||
    val === "mpeda_epht" ||
    val === "harvest_slip" ||
    val === "unrecognized"
  );
}
