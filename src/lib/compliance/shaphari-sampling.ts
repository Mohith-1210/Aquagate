/** Deterministic MPEDA / SHAPHARI cluster pond pre-harvest sampling helper. */

export interface ShaphariClusterSampleResult {
  totalPonds: number;
  rawFormulaCount: number;
  requiredPondsToSample: number;
  formulaLabel: string;
}

/**
 * Computes the minimum randomized ponds to sample across an aquaculture farm cluster
 * under MPEDA / SHAPHARI guidelines: `ceil(sqrt(N)) + 1` (clamped to `totalPonds` when `N < 3`).
 */
export function calculateShaphariClusterSamples(totalPonds: number): ShaphariClusterSampleResult {
  const safeTotal = Number.isFinite(totalPonds) && totalPonds >= 1 ? Math.floor(totalPonds) : 1;
  const rawFormulaCount = Math.ceil(Math.sqrt(safeTotal)) + 1;
  const requiredPondsToSample = Math.min(safeTotal, rawFormulaCount);

  return {
    totalPonds: safeTotal,
    rawFormulaCount,
    requiredPondsToSample,
    formulaLabel: `ceil(√${safeTotal}) + 1 = ${rawFormulaCount}`,
  };
}
