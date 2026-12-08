import { CAA_BANNED_NAME_RX } from "@/lib/compliance/caa-ban-registry";
import { OTC_LIMITS_UG_KG, WITHDRAWAL_DAYS } from "@/lib/compliance/substance-registry";
import { addDaysIso, diffCalendarDays } from "@/lib/extraction/deterministic-parser";
import type { ExtractedInputUsage, ExtractedLotData, SafeHarvestTimeline } from "@/types/audit";

interface CompletedTreatmentRecord {
  inp: ExtractedInputUsage;
  wdDays: number;
  appliedDate: string;
  completeDate: string;
}

interface IncompleteTreatmentMatch {
  inp: ExtractedInputUsage;
  wdDays: number;
  appliedDate: string;
  daysShort: number;
}

/** Deterministic safe harvest timeline, withdrawal delay days, and active-hold evaluation result. */
export interface SafeHarvestComputation {
  permittedInputs: ExtractedInputUsage[];
  otcReading: number;
  safeHarvestDelayDays: number;
  safeHarvestTimeline?: SafeHarvestTimeline;
  activeTreatmentWithdrawalHold: boolean;
  latestCompletedTreatment?: CompletedTreatmentRecord;
}

function resolveWithdrawalDaysForInput(inp?: ExtractedInputUsage): number {
  if (inp?.withdrawalDays && inp.withdrawalDays < 999) return inp.withdrawalDays;
  const n = (inp?.name ?? "").toLowerCase();
  if (n.includes("florfenicol")) return WITHDRAWAL_DAYS.florfenicol;
  if (n.includes("sulfa")) return WITHDRAWAL_DAYS.sulfadimethoxine;
  return WITHDRAWAL_DAYS.oxytetracycline;
}

function evaluateSinglePermittedInput(
  inp: ExtractedInputUsage,
  harvestDate: string
): { completed?: CompletedTreatmentRecord; incomplete?: IncompleteTreatmentMatch } {
  const wdDays = resolveWithdrawalDaysForInput(inp);
  const hasVerifiedAppDate = inp.applicationDateVerified !== false && Boolean(inp.applicationDate?.trim());
  const appliedDate = hasVerifiedAppDate ? inp.applicationDate : harvestDate;
  const rawElapsed = hasVerifiedAppDate ? diffCalendarDays(harvestDate, appliedDate) : 0;
  if (hasVerifiedAppDate && rawElapsed < 0) return {};

  const completed =
    hasVerifiedAppDate && inp.withdrawalDaysVerified === true
      ? { inp, wdDays, appliedDate, completeDate: addDaysIso(appliedDate, wdDays) }
      : undefined;
  const daysShort = Math.max(0, wdDays - rawElapsed);
  const incomplete = daysShort > 0 ? { inp, wdDays, appliedDate, daysShort } : undefined;
  return { completed, incomplete };
}

function scanPermittedInputWithdrawals(permittedInputs: ExtractedInputUsage[], harvestDate: string) {
  let latestCompletedTreatment: CompletedTreatmentRecord | undefined;
  let worstIncomplete: IncompleteTreatmentMatch | undefined;

  for (const inp of permittedInputs) {
    const { completed, incomplete } = evaluateSinglePermittedInput(inp, harvestDate);
    if (
      completed &&
      (!latestCompletedTreatment || completed.completeDate > latestCompletedTreatment.completeDate)
    ) {
      latestCompletedTreatment = completed;
    }
    if (incomplete && (!worstIncomplete || incomplete.daysShort > worstIncomplete.daysShort)) {
      worstIncomplete = incomplete;
    }
  }
  return { latestCompletedTreatment, worstIncomplete };
}

function buildIncompleteWithdrawalResult(params: {
  permittedInputs: ExtractedInputUsage[];
  otcReading: number;
  harvestDate: string;
  worst: IncompleteTreatmentMatch;
  latestCompletedTreatment?: CompletedTreatmentRecord;
}): SafeHarvestComputation {
  const { permittedInputs, otcReading, harvestDate, worst, latestCompletedTreatment } = params;
  const { inp, wdDays, appliedDate, daysShort } = worst;
  const withdrawalCompleteDate = addDaysIso(appliedDate, wdDays);
  const earliestEphtBookingDate = addDaysIso(withdrawalCompleteDate, -5);
  const earliestSafeHarvestDate = addDaysIso(harvestDate, daysShort);

  return {
    permittedInputs,
    otcReading,
    safeHarvestDelayDays: daysShort,
    activeTreatmentWithdrawalHold: true,
    latestCompletedTreatment,
    safeHarvestTimeline: {
      required: true,
      activeTreatmentWithdrawalHold: true,
      drugName: inp.name,
      withdrawalDays: wdDays,
      drugAppliedDate: appliedDate,
      dosage: inp.dosage,
      drugAppliedDateVerified: inp.applicationDateVerified,
      withdrawalDaysVerified: inp.withdrawalDaysVerified,
      withdrawalCompleteDate,
      earliestEphtBookingDate,
      earliestSafeHarvestDate,
      plannedHarvestDate: harvestDate,
      daysShort,
    },
  };
}

function buildOtcExceededTimeline(
  permittedInputs: ExtractedInputUsage[],
  harvestDate: string
): SafeHarvestTimeline {
  const matchingOtcRows = permittedInputs.filter((i) => /oxytetracycline|\botc\b/i.test(i.name));
  const primaryOtc = [...matchingOtcRows].sort((a, b) =>
    (b.applicationDate || "").localeCompare(a.applicationDate || "")
  )[0];
  const wdDays = resolveWithdrawalDaysForInput(primaryOtc);
  const hasPrimaryOtcDate = Boolean(
    primaryOtc?.applicationDateVerified !== false && primaryOtc?.applicationDate?.trim()
  );
  const appliedDate =
    hasPrimaryOtcDate && primaryOtc
      ? primaryOtc.applicationDate
      : addDaysIso(harvestDate, -Math.max(1, wdDays - 6));
  const delayDays = 4;
  const earliestSafeHarvestDate = addDaysIso(harvestDate, delayDays);
  const withdrawalCompleteDate = hasPrimaryOtcDate
    ? addDaysIso(appliedDate, wdDays)
    : earliestSafeHarvestDate;

  return {
    required: true,
    activeTreatmentWithdrawalHold: false,
    drugName: primaryOtc?.name ?? "Oxytetracycline",
    withdrawalDays: wdDays,
    drugAppliedDate: appliedDate,
    dosage: primaryOtc?.dosage,
    drugAppliedDateVerified: hasPrimaryOtcDate,
    withdrawalDaysVerified: primaryOtc?.withdrawalDaysVerified,
    withdrawalCompleteDate,
    earliestEphtBookingDate: addDaysIso(earliestSafeHarvestDate, -2),
    earliestSafeHarvestDate,
    plannedHarvestDate: harvestDate,
    daysShort: delayDays,
  };
}

/**
 * Computes Safe Harvest Date timelines from permitted Doc 03 antimicrobial withdrawal
 * periods or Doc 04 OTC MRL exceedances while separating zero-tolerance CAA prohibitions.
 */
export function computeSafeHarvestSchedule(
  extracted: ExtractedLotData,
  caaBannedDetected: boolean,
  harvestDateVerified: boolean
): SafeHarvestComputation {
  const permittedInputs = extracted.inputsUsed.filter((inp) => !CAA_BANNED_NAME_RX.test(inp.name));
  const otcReading = extracted.labAnalytesUgKg.find((a) => a.key === "oxytetracycline")?.measuredUgKg ?? 0;

  if (
    !harvestDateVerified ||
    caaBannedDetected ||
    (permittedInputs.length === 0 && otcReading <= OTC_LIMITS_UG_KG.euStrictFloor)
  ) {
    return {
      permittedInputs,
      otcReading,
      safeHarvestDelayDays: 0,
      safeHarvestTimeline: undefined,
      activeTreatmentWithdrawalHold: false,
      latestCompletedTreatment: undefined,
    };
  }

  const { latestCompletedTreatment, worstIncomplete } = scanPermittedInputWithdrawals(
    permittedInputs,
    extracted.harvestDate
  );

  if (worstIncomplete) {
    return buildIncompleteWithdrawalResult({
      permittedInputs,
      otcReading,
      harvestDate: extracted.harvestDate,
      worst: worstIncomplete,
      latestCompletedTreatment,
    });
  }

  if (otcReading > OTC_LIMITS_UG_KG.euStrictFloor) {
    return {
      permittedInputs,
      otcReading,
      safeHarvestDelayDays: 4,
      safeHarvestTimeline: buildOtcExceededTimeline(permittedInputs, extracted.harvestDate),
      activeTreatmentWithdrawalHold: false,
      latestCompletedTreatment,
    };
  }

  return {
    permittedInputs,
    otcReading,
    safeHarvestDelayDays: 0,
    safeHarvestTimeline: undefined,
    activeTreatmentWithdrawalHold: false,
    latestCompletedTreatment,
  };
}
