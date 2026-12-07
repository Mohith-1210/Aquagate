import rules from "@/data/regulatory-rules.json";
import { CAA_BANNED_NAME_RX } from "@/lib/compliance/caa-ban-registry";
import { addDaysIso, diffCalendarDays } from "@/lib/extraction/deterministic-parser";
import type { ExtractedInputUsage, ExtractedLotData, SafeHarvestTimeline } from "@/types/audit";

interface CompletedTreatmentRecord {
  inp: ExtractedInputUsage;
  wdDays: number;
  appliedDate: string;
  completeDate: string;
}

export interface SafeHarvestComputation {
  permittedInputs: ExtractedInputUsage[];
  otcReading: number;
  safeHarvestDelayDays: number;
  safeHarvestTimeline?: SafeHarvestTimeline;
  activeTreatmentWithdrawalHold: boolean;
  latestCompletedTreatment?: CompletedTreatmentRecord;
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
  let safeHarvestDelayDays = 0;
  let safeHarvestTimeline: SafeHarvestTimeline | undefined;
  let activeTreatmentWithdrawalHold = false;

  const permittedInputs = extracted.inputsUsed.filter((inp) => !CAA_BANNED_NAME_RX.test(inp.name));
  const otcReading = extracted.labAnalytesUgKg.find((a) => a.key === "oxytetracycline")?.measuredUgKg ?? 0;
  let latestCompletedTreatment: CompletedTreatmentRecord | undefined;

  if (!harvestDateVerified || caaBannedDetected || (permittedInputs.length === 0 && otcReading <= 100)) {
    return {
      permittedInputs,
      otcReading,
      safeHarvestDelayDays,
      safeHarvestTimeline,
      activeTreatmentWithdrawalHold,
      latestCompletedTreatment,
    };
  }

  const resolveWdDays = (inp?: ExtractedInputUsage): number => {
    if (inp?.withdrawalDays && inp.withdrawalDays < 999) return inp.withdrawalDays;
    const n = (inp?.name ?? "").toLowerCase();
    if (n.includes("florfenicol")) return rules.withdrawalPeriodsDays.florfenicol;
    if (n.includes("sulfa")) return rules.withdrawalPeriodsDays.sulfadimethoxine;
    return rules.withdrawalPeriodsDays.oxytetracycline ?? 14;
  };

  let worstIncomplete:
    { inp: ExtractedInputUsage; wdDays: number; appliedDate: string; daysShort: number } | undefined;

  for (const inp of permittedInputs) {
    const wdDays = resolveWdDays(inp);
    const hasVerifiedAppDate = inp.applicationDateVerified !== false && Boolean(inp.applicationDate?.trim());
    const appliedDate = hasVerifiedAppDate ? inp.applicationDate : extracted.harvestDate;
    const rawElapsed = hasVerifiedAppDate ? diffCalendarDays(extracted.harvestDate, appliedDate) : 0;
    if (hasVerifiedAppDate && rawElapsed < 0) continue;

    if (hasVerifiedAppDate && inp.withdrawalDaysVerified === true) {
      const completeDate = addDaysIso(appliedDate, wdDays);
      if (!latestCompletedTreatment || completeDate > latestCompletedTreatment.completeDate) {
        latestCompletedTreatment = { inp, wdDays, appliedDate, completeDate };
      }
    }
    const daysShort = Math.max(0, wdDays - rawElapsed);
    if (daysShort > 0 && (!worstIncomplete || daysShort > worstIncomplete.daysShort)) {
      worstIncomplete = { inp, wdDays, appliedDate, daysShort };
    }
  }

  if (worstIncomplete) {
    activeTreatmentWithdrawalHold = true;
    const { inp, wdDays, appliedDate, daysShort } = worstIncomplete;
    const withdrawalCompleteDate = addDaysIso(appliedDate, wdDays);
    const earliestEphtBookingDate = addDaysIso(withdrawalCompleteDate, -5);
    const earliestSafeHarvestDate = addDaysIso(extracted.harvestDate, daysShort);
    safeHarvestDelayDays = daysShort;
    safeHarvestTimeline = {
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
      plannedHarvestDate: extracted.harvestDate,
      daysShort,
    };
  } else if (otcReading > 100) {
    const matchingOtcRows = permittedInputs.filter((i) => /oxytetracycline|\botc\b/i.test(i.name));
    const primaryOtc = matchingOtcRows
      .slice()
      .sort((a, b) => (b.applicationDate || "").localeCompare(a.applicationDate || ""))[0];
    const wdDays = resolveWdDays(primaryOtc);
    const hasPrimaryOtcDate = Boolean(
      primaryOtc && primaryOtc.applicationDateVerified !== false && primaryOtc.applicationDate?.trim()
    );
    const appliedDate =
      hasPrimaryOtcDate && primaryOtc
        ? primaryOtc.applicationDate
        : addDaysIso(extracted.harvestDate, -Math.max(1, wdDays - 6));
    safeHarvestDelayDays = 4;
    const earliestSafeHarvestDate = addDaysIso(extracted.harvestDate, safeHarvestDelayDays);
    const withdrawalCompleteDate = hasPrimaryOtcDate
      ? addDaysIso(appliedDate, wdDays)
      : earliestSafeHarvestDate;
    safeHarvestTimeline = {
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
      plannedHarvestDate: extracted.harvestDate,
      daysShort: safeHarvestDelayDays,
    };
  }

  return {
    permittedInputs,
    otcReading,
    safeHarvestDelayDays,
    safeHarvestTimeline,
    activeTreatmentWithdrawalHold,
    latestCompletedTreatment,
  };
}
