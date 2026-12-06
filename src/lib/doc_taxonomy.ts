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
    const updated = [...items];
    for (const idx of recognizedIndices) {
      const orig = updated[idx];
      updated[idx] = {
        ...orig,
        docType: "unrecognized",
        confidence: "low",
        reason: "All 5 mandatory slots are already assigned — review or clear an existing slot first",
      };
    }
    return updated;
  }

  // Build effective scoring vectors WITHOUT mutating orig.scores (which stays raw evidence)
  const effectiveVectors: Record<MandatoryDocKey, number>[] = recognizedIndices.map((idx) => {
    const item = items[idx];
    const base: Record<MandatoryDocKey, number> = {
      caa_farm_id: item.scores?.caa_farm_id ?? 0,
      hatchery_cert: item.scores?.hatchery_cert ?? 0,
      input_log: item.scores?.input_log ?? 0,
      mpeda_epht: item.scores?.mpeda_epht ?? 0,
      harvest_slip: item.scores?.harvest_slip ?? 0,
    };

    if (item.method === "gemini-2.5-flash" && item.docType !== "unrecognized") {
      // Guarantee Gemini's primary category beats secondary header keywords when uncollided,
      // while allowing genuine multi-file collisions to resolve via qualified alternates.
      const maxAlt = Math.max(
        0,
        ...MANDATORY_DOC_KEYS.filter((k) => k !== item.docType).map((k) => base[k])
      );
      const margin = item.confidence === "high" ? 25 : item.confidence === "medium" ? 15 : 8;
      base[item.docType] = Math.max(base[item.docType], maxAlt + margin);
    } else if (item.docType !== "unrecognized" && !item.scores) {
      base[item.docType] = item.confidence === "high" ? 25 : item.confidence === "medium" ? 15 : 8;
    }
    return base;
  });

  // Bitmask DP over K <= 5 slots (at most 32 states per document — O(M * 32 * 5))
  const m = recognizedIndices.length;
  const k = slotPool.length;
  const numMasks = 1 << k;

  let prevScore = new Array<number>(numMasks).fill(-1);
  let prevCount = new Array<number>(numMasks).fill(-1);
  prevScore[0] = 0;
  prevCount[0] = 0;

  const parentMaskTable: Int8Array[] = [];
  const chosenSlotTable: Int8Array[] = [];

  for (let i = 0; i < m; i++) {
    const nextScore = new Array<number>(numMasks).fill(-1);
    const nextCount = new Array<number>(numMasks).fill(-1);
    const pMaskRow = new Int8Array(numMasks).fill(-1);
    const cSlotRow = new Int8Array(numMasks).fill(-1);

    for (let mask = 0; mask < numMasks; mask++) {
      if (prevScore[mask] < 0) continue;

      // Option 1: Leave file i unassigned (stay in same mask)
      if (
        prevScore[mask] > nextScore[mask] ||
        (prevScore[mask] === nextScore[mask] && prevCount[mask] > nextCount[mask])
      ) {
        nextScore[mask] = prevScore[mask];
        nextCount[mask] = prevCount[mask];
        pMaskRow[mask] = mask;
        cSlotRow[mask] = -1;
      }

      // Option 2: Assign file i to unoccupied slot s meeting minimum evidence threshold
      for (let s = 0; s < k; s++) {
        if ((mask & (1 << s)) !== 0) continue;
        const slotKey = slotPool[s];
        const weight = effectiveVectors[i][slotKey];
        if (weight < MIN_SLOT_EVIDENCE_SCORE) continue;

        const nextMask = mask | (1 << s);
        const candScore = prevScore[mask] + weight;
        const candCount = prevCount[mask] + 1;
        if (
          candScore > nextScore[nextMask] ||
          (candScore === nextScore[nextMask] && candCount > nextCount[nextMask])
        ) {
          nextScore[nextMask] = candScore;
          nextCount[nextMask] = candCount;
          pMaskRow[nextMask] = mask;
          cSlotRow[nextMask] = s;
        }
      }
    }

    prevScore = nextScore;
    prevCount = nextCount;
    parentMaskTable.push(pMaskRow);
    chosenSlotTable.push(cSlotRow);
  }

  let bestMask = 0;
  for (let mask = 1; mask < numMasks; mask++) {
    if (
      prevScore[mask] > prevScore[bestMask] ||
      (prevScore[mask] === prevScore[bestMask] && prevCount[mask] > prevCount[bestMask])
    ) {
      bestMask = mask;
    }
  }

  const bestAssignment: Array<MandatoryDocKey | null> = new Array(m).fill(null);
  let traceMask = bestMask;
  for (let i = m - 1; i >= 0; i--) {
    const slotIdx = chosenSlotTable[i][traceMask];
    if (slotIdx >= 0) {
      bestAssignment[i] = slotPool[slotIdx];
    }
    const prevM = parentMaskTable[i][traceMask];
    traceMask = prevM >= 0 ? prevM : 0;
  }

  // Keep raw orig.scores pristine so subsequent folder passes never double-count Gemini bonuses
  const updated = [...items];
  for (let i = 0; i < m; i++) {
    const targetIdx = recognizedIndices[i];
    const assignedSlot = bestAssignment[i];
    const orig = updated[targetIdx];
    if (!assignedSlot) {
      updated[targetIdx] = {
        ...orig,
        docType: "unrecognized",
        confidence: "low",
        reason: "Duplicate or low-evidence document — no eligible remaining slot",
      };
      continue;
    }
    updated[targetIdx] = {
      ...orig,
      docType: assignedSlot,
      reason:
        orig.docType === assignedSlot
          ? orig.reason
          : `Assigned 1-to-1 to ${DOC_KEY_LABELS[assignedSlot]}`,
    };
  }

  return updated;
}
