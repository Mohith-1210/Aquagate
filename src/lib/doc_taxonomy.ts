import type { ClassifyFileResult, MandatoryDocKey } from "@/types/audit";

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

export const DOC_KEY_LABELS: Record<MandatoryDocKey, string> = {
  caa_farm_id: "CAA Farm ID Certificate",
  hatchery_cert: "Hatchery Seed Certificate",
  input_log: "Farm Input & Medicine Log",
  mpeda_epht: "MPEDA e-PHT Lab Test Report",
  harvest_slip: "Harvest Batch Slip",
};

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
  }
}

/** Minimum heuristic score required for an alternate slot candidate to be eligible. */
const MIN_SLOT_EVIDENCE_SCORE = 3;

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
  const recognizedIndices: number[] = [];
  items.forEach((item, idx) => {
    const scores = item.scores;
    const maxScore = scores ? Math.max(...Object.values(scores)) : 0;
    const isExplicitGeminiRejection =
      item.method === "gemini-2.5-flash" && item.docType === "unrecognized";
    if (!isExplicitGeminiRejection && (item.docType !== "unrecognized" || maxScore >= MIN_SLOT_EVIDENCE_SCORE)) {
      recognizedIndices.push(idx);
    }
  });

  if (recognizedIndices.length === 0) {
    return items;
  }

  // Strictly restrict assignment to still-available slots; never reopen already-occupied slots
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

  // Build effective scoring vectors WITHOUT mutating orig.scores (which stays raw evidence)
  const effectiveVectors: Array<Map<MandatoryDocKey, number>> = recognizedIndices.map((idx) => {
    const item = items.at(idx)!;
    const base = new Map<MandatoryDocKey, number>([
      ["caa_farm_id", item.scores?.caa_farm_id ?? 0],
      ["hatchery_cert", item.scores?.hatchery_cert ?? 0],
      ["input_log", item.scores?.input_log ?? 0],
      ["mpeda_epht", item.scores?.mpeda_epht ?? 0],
      ["harvest_slip", item.scores?.harvest_slip ?? 0],
    ]);

    if (item.method === "gemini-2.5-flash" && item.docType !== "unrecognized") {
      // Guarantee Gemini's primary category beats secondary header keywords when uncollided,
      // while allowing genuine multi-file collisions to resolve via qualified alternates.
      const maxAlt = Math.max(
        0,
        ...MANDATORY_DOC_KEYS.filter((k) => k !== item.docType).map((k) => base.get(k) ?? 0)
      );
      const margin = item.confidence === "high" ? 25 : item.confidence === "medium" ? 15 : 8;
      base.set(item.docType, Math.max(base.get(item.docType) ?? 0, maxAlt + margin));
    } else if (item.docType !== "unrecognized" && !item.scores) {
      base.set(item.docType, item.confidence === "high" ? 25 : item.confidence === "medium" ? 15 : 8);
    }
    return base;
  });

  // Bitmask DP over K <= 5 slots (at most 32 states per document — O(M * 32 * 5))
  const m = recognizedIndices.length;
  const k = slotPool.length;
  const numMasks = 1 << k;

  interface DpTransition {
    score: number;
    count: number;
    parentMask: number;
    chosenSlot: number;
  }

  let prevStates = new Map<number, { score: number; count: number }>([
    [0, { score: 0, count: 0 }],
  ]);
  const transitionsTable: Array<Map<number, { parentMask: number; chosenSlot: number }>> = [];

  for (let i = 0; i < m; i++) {
    const nextStates = new Map<number, DpTransition>();
    const vec = effectiveVectors.at(i)!;

    for (const [mask, prevState] of prevStates.entries()) {
      // Option 1: Leave file i unassigned (stay in same mask)
      const existingSame = nextStates.get(mask);
      if (
        !existingSame ||
        prevState.score > existingSame.score ||
        (prevState.score === existingSame.score && prevState.count > existingSame.count)
      ) {
        nextStates.set(mask, {
          score: prevState.score,
          count: prevState.count,
          parentMask: mask,
          chosenSlot: -1,
        });
      }

      // Option 2: Assign file i to unoccupied slot s meeting minimum evidence threshold
      for (let s = 0; s < k; s++) {
        if ((mask & (1 << s)) !== 0) continue;
        const slotKey = slotPool.at(s)!;
        const weight = vec.get(slotKey) ?? 0;
        if (weight < MIN_SLOT_EVIDENCE_SCORE) continue;

        const nextMask = mask | (1 << s);
        const candScore = prevState.score + weight;
        const candCount = prevState.count + 1;
        const existingNext = nextStates.get(nextMask);
        if (
          !existingNext ||
          candScore > existingNext.score ||
          (candScore === existingNext.score && candCount > existingNext.count)
        ) {
          nextStates.set(nextMask, {
            score: candScore,
            count: candCount,
            parentMask: mask,
            chosenSlot: s,
          });
        }
      }
    }

    const compactNext = new Map<number, { score: number; count: number }>();
    const traceRow = new Map<number, { parentMask: number; chosenSlot: number }>();
    for (const [maskKey, st] of nextStates.entries()) {
      compactNext.set(maskKey, { score: st.score, count: st.count });
      traceRow.set(maskKey, { parentMask: st.parentMask, chosenSlot: st.chosenSlot });
    }
    prevStates = compactNext;
    transitionsTable.push(traceRow);
  }

  let bestMask = 0;
  let bestScore = -1;
  let bestCount = -1;
  for (let mask = 0; mask < numMasks; mask++) {
    const st = prevStates.get(mask);
    if (!st) continue;
    if (st.score > bestScore || (st.score === bestScore && st.count > bestCount)) {
      bestScore = st.score;
      bestCount = st.count;
      bestMask = mask;
    }
  }

  const assignmentByDocIdx = new Map<number, MandatoryDocKey | null>();
  let traceMask = bestMask;
  for (let i = m - 1; i >= 0; i--) {
    const tr = transitionsTable.at(i)?.get(traceMask);
    const slotIdx = tr?.chosenSlot ?? -1;
    const assignedKey = slotIdx >= 0 ? (slotPool.at(slotIdx) ?? null) : null;
    const targetDocIdx = recognizedIndices.at(i)!;
    assignmentByDocIdx.set(targetDocIdx, assignedKey);
    traceMask = tr && tr.parentMask >= 0 ? tr.parentMask : 0;
  }

  // Keep raw orig.scores pristine so subsequent folder passes never double-count Gemini bonuses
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
        orig.docType === assignedSlot
          ? orig.reason
          : `Assigned 1-to-1 to ${getDocKeyLabel(assignedSlot)}`,
    };
  });
}
