import { extractDocumentTextTier1 } from "@/lib/pdf-extractor";
import {
  MANDATORY_DOCS,
  MANDATORY_DOC_KEYS,
  assignOptimalOneToOneSlots,
  type MandatoryDocSpec,
} from "@/lib/doc_taxonomy";
import type { ClassifiedDocType, ClassifyFileResult, MandatoryDocKey } from "@/types/audit";

export { MANDATORY_DOCS, MANDATORY_DOC_KEYS, assignOptimalOneToOneSlots };
export type { MandatoryDocSpec };

/**
 * Extracts real Unicode readable text from uploaded PDFs via unpdf (or UTF-8 for plain text).
 * Zero binary latin1 / zlib regex hacks.
 */
export async function extractReadableTextFromBuffer(buf: Buffer, mimeType: string): Promise<string> {
  const { text } = await extractDocumentTextTier1(buf, mimeType);
  return text;
}

interface WeightedSignal {
  pattern: RegExp;
  weight: number;
  tag: string;
  qualifies?: boolean;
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
      { pattern: /farm[\s_-]*registration/i, weight: 5, tag: "farm registration" },
      { pattern: /coastal[\s_-]+aquaculture[\s_-]+authority/i, weight: 2, tag: "coastal aquaculture authority", qualifies: false },
      { pattern: /gps[\s_-]*coordinates/i, weight: 2, tag: "gps coordinates", qualifies: false },
    ],
  },
];

export interface DocumentScoreEvaluation {
  scores: Record<MandatoryDocKey, number>;
  matchedTags: Record<MandatoryDocKey, string[]>;
  topKey: MandatoryDocKey;
  topScore: number;
}

/**
 * Evaluates a file across all 5 mandatory categories giving 3x weight to the
 * filename and first 600 characters (document header/title) vs 1x for body text.
 */
export function scoreDocumentAcrossCategories(
  fileName: string,
  textContent: string
): DocumentScoreEvaluation {
  const normalizedName = fileName.replace(/[_-]+/g, " ");
  const trimmedText = textContent.trim();
  const headerSegment = `${normalizedName}\n${trimmedText.slice(0, 600)}`;
  const bodySegment = trimmedText.slice(600);

  const scores = new Map<MandatoryDocKey, number>([
    ["caa_farm_id", 0],
    ["hatchery_cert", 0],
    ["input_log", 0],
    ["mpeda_epht", 0],
    ["harvest_slip", 0],
  ]);
  const matchedTags = new Map<MandatoryDocKey, string[]>([
    ["caa_farm_id", []],
    ["hatchery_cert", []],
    ["input_log", []],
    ["mpeda_epht", []],
    ["harvest_slip", []],
  ]);

  for (const rule of WEIGHTED_CLASSIFICATION_RULES) {
    let score = 0;
    let hasQualifyingSignal = false;
    const tags: string[] = [];
    for (const sig of rule.signals) {
      let matched = false;
      if (sig.pattern.test(headerSegment)) {
        score += sig.weight * 3;
        tags.push(sig.tag);
        matched = true;
      } else if (
        (bodySegment && sig.pattern.test(bodySegment)) ||
        (trimmedText && sig.pattern.test(trimmedText))
      ) {
        score += sig.weight;
        tags.push(sig.tag);
        matched = true;
      }
      if (matched && sig.qualifies !== false) {
        hasQualifyingSignal = true;
      }
    }
    scores.set(rule.key, hasQualifyingSignal ? score : 0);
    matchedTags.set(rule.key, hasQualifyingSignal ? tags : []);
  }

  let topKey: MandatoryDocKey = "caa_farm_id";
  let topScore = -1;
  for (const key of MANDATORY_DOC_KEYS) {
    const scoreVal = scores.get(key) ?? 0;
    if (scoreVal > topScore) {
      topScore = scoreVal;
      topKey = key;
    }
  }

  return {
    scores: {
      caa_farm_id: scores.get("caa_farm_id") ?? 0,
      hatchery_cert: scores.get("hatchery_cert") ?? 0,
      input_log: scores.get("input_log") ?? 0,
      mpeda_epht: scores.get("mpeda_epht") ?? 0,
      harvest_slip: scores.get("harvest_slip") ?? 0,
    },
    matchedTags: {
      caa_farm_id: matchedTags.get("caa_farm_id") ?? [],
      hatchery_cert: matchedTags.get("hatchery_cert") ?? [],
      input_log: matchedTags.get("input_log") ?? [],
      mpeda_epht: matchedTags.get("mpeda_epht") ?? [],
      harvest_slip: matchedTags.get("harvest_slip") ?? [],
    },
    topKey,
    topScore,
  };
}

export function classifyDocumentByContentAndName(
  fileName: string,
  textContent: string
): ClassifyFileResult {
  const evaluation = scoreDocumentAcrossCategories(fileName, textContent);

  if (evaluation.topScore < 3) {
    return {
      fileName,
      docType: "unrecognized",
      confidence: "low",
      reason: "Unrecognized document — please upload one of the 5 required pre-harvest records.",
      method: "content-keyword-fallback",
      scores: evaluation.scores,
    };
  }

  const label =
    WEIGHTED_CLASSIFICATION_RULES.find((r) => r.key === evaluation.topKey)?.label ??
    evaluation.topKey;
  const tags = evaluation.matchedTags[evaluation.topKey];

  return {
    fileName,
    docType: evaluation.topKey,
    confidence: evaluation.topScore >= 10 ? "high" : evaluation.topScore >= 5 ? "medium" : "low",
    reason: `Matched ${label} (${tags.slice(0, 3).join(", ")})`,
    method: "content-keyword-fallback",
    scores: evaluation.scores,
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
