import type { ClassifyFileResult, MandatoryDocKey } from "@/types/audit";

/** UI metadata and slot specification for one of the 5 mandatory pre-harvest documents. */
export interface MandatoryDocSpec {
  num: string;
  key: MandatoryDocKey;
  title: string;
  shortLabel: string;
  detail: string;
}

/** Canonical ordered list of the 5 mandatory AquaGate dossier slots (`01` through `05`). */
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
    detail:
      "Complete culture-cycle record of feeds, probiotics, and any veterinary drugs with cessation dates.",
  },
  {
    num: "04",
    key: "mpeda_epht",
    title: "4. MPEDA e-PHT Lab Test Report",
    shortLabel: "MPEDA e-PHT Lab Test Report",
    detail:
      "ELISA / LC-MS/MS residue measurements (µg/kg) verified within the mandatory 20-day validity window.",
  },
  {
    num: "05",
    key: "harvest_slip",
    title: "5. Harvest Batch Slip",
    shortLabel: "Harvest Batch Slip",
    detail:
      "Planned harvest date, estimated biomass tonnage, lot number, and target export destination markets.",
  },
];

/** Ordered tuple of canonical mandatory slot keys derived from `MANDATORY_DOCS`. */
export const MANDATORY_DOC_KEYS: MandatoryDocKey[] = MANDATORY_DOCS.map((d) => d.key);

const DOC_KEY_LABELS: Record<MandatoryDocKey, string> = {
  caa_farm_id: "CAA Farm ID Certificate",
  hatchery_cert: "Hatchery Seed Certificate",
  input_log: "Farm Input & Medicine Log",
  mpeda_epht: "MPEDA e-PHT Lab Test Report",
  harvest_slip: "Harvest Batch Slip",
};

function assertNever(value: never): never {
  throw new Error(`Unexpected mandatory document key: ${String(value)}`);
}

function getDocKeyLabel(key: MandatoryDocKey): string {
  switch (key) {
    case "caa_farm_id":
      return DOC_KEY_LABELS.caa_farm_id;
    case "hatchery_cert":
      return DOC_KEY_LABELS.hatchery_cert;
    case "input_log":
      return DOC_KEY_LABELS.input_log;
    case "mpeda_epht":
      return DOC_KEY_LABELS.mpeda_epht;
    case "harvest_slip":
      return DOC_KEY_LABELS.harvest_slip;
    default:
      return assertNever(key);
  }
}

/** Minimum heuristic score required for an alternate slot candidate to be eligible. */
const MIN_SLOT_EVIDENCE_SCORE = 3;

interface DpTransition {
  score: number;
  count: number;
  parentMask: number;
  chosenSlot: number;
}

function confidenceMargin(confidence: ClassifyFileResult["confidence"]): number {
  if (confidence === "high") return 25;
  return confidence === "medium" ? 15 : 8;
}

function buildEffectiveScoreVector(item: ClassifyFileResult): Map<MandatoryDocKey, number> {
  const scoreLookup = new Map<string, number>(Object.entries(item.scores ?? {}));
  const base = new Map<MandatoryDocKey, number>(
    MANDATORY_DOC_KEYS.map((key) => [key, scoreLookup.get(key) ?? 0])
  );
  if (item.method === "gemini-2.5-flash" && item.docType !== "unrecognized") {
    const maxAlt = Math.max(
      0,
      ...MANDATORY_DOC_KEYS.filter((k) => k !== item.docType).map((k) => base.get(k) ?? 0)
    );
    base.set(item.docType, Math.max(base.get(item.docType) ?? 0, maxAlt + confidenceMargin(item.confidence)));
  } else if (item.docType !== "unrecognized" && !item.scores) {
    base.set(item.docType, confidenceMargin(item.confidence));
  }
  return base;
}

function upsertDpTransition(
  nextStates: Map<number, DpTransition>,
  nextMask: number,
  candidate: DpTransition
): void {
  const existing = nextStates.get(nextMask);
  const isBetter =
    !existing ||
    candidate.score > existing.score ||
    (candidate.score === existing.score && candidate.count > existing.count);
  if (isBetter) nextStates.set(nextMask, candidate);
}

function advanceSlotDpStep(
  prevStates: Map<number, { score: number; count: number }>,
  vec: Map<MandatoryDocKey, number>,
  slotPool: MandatoryDocKey[]
) {
  const nextStates = new Map<number, DpTransition>();
  for (const [mask, prevState] of prevStates.entries()) {
    upsertDpTransition(nextStates, mask, {
      score: prevState.score,
      count: prevState.count,
      parentMask: mask,
      chosenSlot: -1,
    });
    for (let s = 0; s < slotPool.length; s++) {
      if ((mask & (1 << s)) !== 0) continue;
      const slotKey = slotPool.at(s);
      if (!slotKey) continue;
      const weight = vec.get(slotKey) ?? 0;
      if (weight < MIN_SLOT_EVIDENCE_SCORE) continue;
      upsertDpTransition(nextStates, mask | (1 << s), {
        score: prevState.score + weight,
        count: prevState.count + 1,
        parentMask: mask,
        chosenSlot: s,
      });
    }
  }
  const compactNext = new Map<number, { score: number; count: number }>();
  const traceRow = new Map<number, { parentMask: number; chosenSlot: number }>();
  for (const [maskKey, st] of nextStates.entries()) {
    compactNext.set(maskKey, { score: st.score, count: st.count });
    traceRow.set(maskKey, { parentMask: st.parentMask, chosenSlot: st.chosenSlot });
  }
  return { compactNext, traceRow };
}

function pickBestFinalMask(
  prevStates: Map<number, { score: number; count: number }>,
  slotCount: number
): number {
  let bestMask = 0;
  let bestScore = -1;
  let bestCount = -1;
  for (let mask = 0; mask < 1 << slotCount; mask++) {
    const st = prevStates.get(mask);
    if (!st) continue;
    if (st.score > bestScore || (st.score === bestScore && st.count > bestCount)) {
      bestScore = st.score;
      bestCount = st.count;
      bestMask = mask;
    }
  }
  return bestMask;
}

function solveOneToOneAssignment(
  effectiveVectors: Array<Map<MandatoryDocKey, number>>,
  recognizedIndices: number[],
  slotPool: MandatoryDocKey[]
): Map<number, MandatoryDocKey | null> {
  let prevStates = new Map<number, { score: number; count: number }>([[0, { score: 0, count: 0 }]]);
  const transitionsTable: Array<Map<number, { parentMask: number; chosenSlot: number }>> = [];

  for (const vec of effectiveVectors) {
    const step = advanceSlotDpStep(prevStates, vec, slotPool);
    prevStates = step.compactNext;
    transitionsTable.push(step.traceRow);
  }

  const assignmentByDocIdx = new Map<number, MandatoryDocKey | null>();
  let traceMask = pickBestFinalMask(prevStates, slotPool.length);
  for (let i = recognizedIndices.length - 1; i >= 0; i--) {
    const tr = transitionsTable.at(i)?.get(traceMask);
    const slotIdx = tr?.chosenSlot ?? -1;
    const assignedKey = slotIdx >= 0 ? (slotPool.at(slotIdx) ?? null) : null;
    const docIndex = recognizedIndices.at(i);
    if (docIndex !== undefined) assignmentByDocIdx.set(docIndex, assignedKey);
    traceMask = tr && tr.parentMask >= 0 ? tr.parentMask : 0;
  }
  return assignmentByDocIdx;
}

/**
 * Computes the globally optimal 1-to-1 assignment of recognized files to unoccupied
 * mandatory slots using bounded O(N * 2^K) bitmask DP (at most 32 states for 5 slots),
 * preserving explicit Gemini rejections, avoiding slot reopening, and leaving duplicates
 * or low-evidence files unassigned ("unrecognized").
 */
export function assignOptimalOneToOneSlots(
  items: ClassifyFileResult[],
  alreadyOccupiedSlots?: Set<MandatoryDocKey>
): ClassifyFileResult[] {
  const recognizedIndices = items
    .map((item, idx) => {
      const maxScore = item.scores ? Math.max(...Object.values(item.scores)) : 0;
      const isGeminiReject = item.method === "gemini-2.5-flash" && item.docType === "unrecognized";
      return !isGeminiReject && (item.docType !== "unrecognized" || maxScore >= MIN_SLOT_EVIDENCE_SCORE)
        ? idx
        : -1;
    })
    .filter((idx) => idx >= 0);

  if (recognizedIndices.length === 0) return items;
  const slotPool = MANDATORY_DOC_KEYS.filter((k) => !alreadyOccupiedSlots?.has(k));

  if (slotPool.length === 0) {
    const blockedSet = new Set(recognizedIndices);
    return items.map((orig, idx) =>
      blockedSet.has(idx)
        ? {
            ...orig,
            docType: "unrecognized",
            confidence: "low",
            reason: "All 5 mandatory slots are already assigned — review or clear an existing slot first",
          }
        : orig
    );
  }

  const effectiveVectors = recognizedIndices.flatMap((idx) => {
    const item = items.at(idx);
    return item ? [buildEffectiveScoreVector(item)] : [];
  });
  const assignmentByDocIdx = solveOneToOneAssignment(effectiveVectors, recognizedIndices, slotPool);

  return items.map((orig, idx) => {
    if (!assignmentByDocIdx.has(idx)) return orig;
    const assignedSlot = assignmentByDocIdx.get(idx);
    if (!assignedSlot) {
      return {
        ...orig,
        docType: "unrecognized",
        confidence: "low",
        reason: "Duplicate or low-evidence document — no eligible remaining slot",
      };
    }
    return {
      ...orig,
      docType: assignedSlot,
      reason:
        orig.docType === assignedSlot ? orig.reason : `Assigned 1-to-1 to ${getDocKeyLabel(assignedSlot)}`,
    };
  });
}
