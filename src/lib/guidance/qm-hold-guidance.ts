import { isCoreResiduePanelComplete } from "@/lib/compliance/compliance-engine";
import type { QmBriefContext } from "@/lib/guidance/qm-findings-builder";
import {
  formatDateHuman,
  resolveHoldDestinationCopy,
  type HoldReasonKey,
  type QmDestinationGuidance,
} from "@/lib/guidance/qm-formatters";
import type { AuditRunResult, SafeHarvestTimeline } from "@/types/audit";

interface HoldEvaluationFlags {
  needsEphtOrRecordHold: boolean;
  allCoreResiduesPrinted: boolean;
  needsFreshEphtSampleOrCert: boolean;
  hasMissingHarvestOnlyWithIssueDate: boolean;
  hasCrossDocMismatch: boolean;
  hasGenericBlockedHold: boolean;
}

function computeEphtHoldSignals(audit: AuditRunResult, ctx: QmBriefContext) {
  const hasRawIssueDate = Boolean(audit.extracted.ephtIssueDate?.trim());
  const unverifiedEphtForHold = !ctx.ephtIssueVerified && !ctx.legacyEphtUnknown;
  const hasMissingHarvestOnlyWithIssueDate =
    !ctx.harvestDateVerified && hasRawIssueDate && !ctx.legacyEphtUnknown;
  const ageOutOfRange = ctx.ephtAge > 20 || ctx.ephtAge < 0;
  const expiredKnownOrLegacy = ageOutOfRange && (ctx.ephtIssueVerified || ctx.legacyEphtUnknown);
  const missingBothKnownLegacy =
    !ctx.legacyEphtUnknown &&
    ((unverifiedEphtForHold && ctx.harvestDateVerified) || (!ctx.harvestDateVerified && !hasRawIssueDate));
  const needsFreshEphtSampleOrCert = expiredKnownOrLegacy || missingBothKnownLegacy;
  const hasEphtHold = unverifiedEphtForHold || needsFreshEphtSampleOrCert;
  return { hasEphtHold, needsFreshEphtSampleOrCert, hasMissingHarvestOnlyWithIssueDate };
}

function evaluateHoldConditionFlags(
  audit: AuditRunResult,
  ctx: QmBriefContext,
  passingCount: number
): HoldEvaluationFlags {
  const allCoreResiduesPrinted = isCoreResiduePanelComplete(audit.extracted);
  const { hasEphtHold, needsFreshEphtSampleOrCert, hasMissingHarvestOnlyWithIssueDate } =
    computeEphtHoldSignals(audit, ctx);
  const alert = audit.integrityAlert;
  const hasCrossDocMismatch = Boolean(alert?.detected) && (alert?.conflicts.length ?? 0) > 0;
  const hasGenericBlockedHold = [
    audit.verdictStatus === "Blocked",
    allCoreResiduesPrinted,
    !hasEphtHold,
    !hasCrossDocMismatch,
    !ctx.hasTreatmentChronologyConflict,
    !ctx.hasUnverifiedHarvestWithTreatment,
  ].every(Boolean);

  const noMarketPassedWithoutHold =
    allCoreResiduesPrinted &&
    !audit.safeHarvestTimeline?.required &&
    ctx.otcFail.length === 0 &&
    passingCount === 0;
  const needsEphtOrRecordHold = [
    hasEphtHold,
    !ctx.harvestDateVerified,
    hasCrossDocMismatch,
    ctx.hasTreatmentChronologyConflict,
    ctx.hasUnverifiedHarvestWithTreatment,
    ctx.hasUnverifiedWdHold,
    ctx.hasPostWithdrawalSampleHold,
    hasGenericBlockedHold,
    noMarketPassedWithoutHold,
  ].some(Boolean);

  return {
    allCoreResiduesPrinted,
    needsEphtOrRecordHold,
    needsFreshEphtSampleOrCert,
    hasMissingHarvestOnlyWithIssueDate,
    hasCrossDocMismatch,
    hasGenericBlockedHold,
  };
}

function classifyHoldReason(ctx: QmBriefContext, flags: HoldEvaluationFlags): HoldReasonKey {
  if (!flags.needsEphtOrRecordHold && !flags.allCoreResiduesPrinted) return "panel_only";
  if (flags.needsEphtOrRecordHold && !flags.allCoreResiduesPrinted) return "combined_panel_and_record";
  if (flags.hasMissingHarvestOnlyWithIssueDate) return "missing_harvest_with_issue";
  if (ctx.hasUnverifiedWdHold) return "unverified_wd";
  if (ctx.hasPostWithdrawalSampleHold) return "post_wd_sample";
  if (ctx.hasTreatmentChronologyConflict) return "treatment_chronology";
  if (ctx.hasUnverifiedHarvestWithTreatment) return "unverified_harvest_with_treatment";
  return "generic_recertify";
}

function buildTimelineBookingNextStep(
  timeline: SafeHarvestTimeline,
  needsFreshEphtSampleOrCert: boolean
): string {
  const useWdDate =
    (timeline.activeTreatmentWithdrawalHold !== false &&
      timeline.withdrawalCompleteDate > timeline.earliestSafeHarvestDate) ||
    timeline.activeTreatmentWithdrawalHold;
  const collectDate = formatDateHuman(
    useWdDate ? timeline.withdrawalCompleteDate : timeline.earliestSafeHarvestDate
  );
  const suffix = needsFreshEphtSampleOrCert
    ? " (ensuring replacement certificate issue date is within 20 days prior to planned harvest)"
    : "";
  return `Complete ${timeline.drugName} withdrawal/clearance first; reserve MPEDA e-PHT booking from ${formatDateHuman(timeline.earliestEphtBookingDate)} and collect pond-side sample ONLY on or after ${collectDate}${suffix}.`;
}

function buildEphtSampleNextStep(
  audit: AuditRunResult,
  ctx: QmBriefContext,
  flags: HoldEvaluationFlags
): string[] {
  const needsStep = [
    flags.needsFreshEphtSampleOrCert,
    ctx.hasPostWithdrawalSampleHold,
    flags.hasGenericBlockedHold,
    !flags.allCoreResiduesPrinted && Boolean(audit.safeHarvestTimeline?.required),
  ].some(Boolean);
  if (!needsStep) return [];

  const timeline = audit.safeHarvestTimeline;
  if (timeline?.required && !ctx.hasTreatmentChronologyConflict && ctx.harvestDateVerified) {
    return [buildTimelineBookingNextStep(timeline, flags.needsFreshEphtSampleOrCert)];
  }
  if (ctx.hasPostWithdrawalSampleHold && flags.needsFreshEphtSampleOrCert) {
    return [
      `Submit a passing MPEDA e-PHT report meeting BOTH requirements: a verified Sample Collection Date on or after ${ctx.postWdCompleteText} AND a certificate issue date within 20 days prior to planned harvest.`,
    ];
  }
  if (ctx.hasPostWithdrawalSampleHold) {
    return [
      `Submit a passing MPEDA e-PHT report with a verified Sample Collection Date on or after ${ctx.postWdCompleteText} (a certificate issue date alone without collection-date proof cannot clear a post-withdrawal hold).`,
    ];
  }
  return [
    "Draw a fresh MPEDA e-PHT laboratory sample at pond-side (or provide the attested certificate showing issue date ≤20 days prior to planned harvest).",
  ];
}

/**
 * Evaluates whether the audited lot falls under an administrative, e-PHT, panel, or verification hold
 * and returns plain-English Quality Manager hold routing & steps if applicable.
 */
export function buildHoldDestinationIfApplicable(
  audit: AuditRunResult,
  ctx: QmBriefContext,
  passingCount: number
): { destination: QmDestinationGuidance; nextSteps: string[] } | null {
  const flags = evaluateHoldConditionFlags(audit, ctx, passingCount);
  if (!flags.needsEphtOrRecordHold && flags.allCoreResiduesPrinted) return null;

  const reason = classifyHoldReason(ctx, flags);
  const isPanelOnly = reason === "panel_only";
  const { headline, explanation } = resolveHoldDestinationCopy(reason, ctx.issueText, ctx.postWdCompleteText);
  const otcFailNote =
    !flags.allCoreResiduesPrinted && (ctx.otcFail.length > 0 || ctx.sulfVal > 100)
      ? [
          `Retain destination holds on exceedances (${ctx.otcVal > 100 ? `Oxytetracycline ${ctx.otcVal.toFixed(1)} µg/kg` : `Sulfonamides ${ctx.sulfVal.toFixed(1)} µg/kg`} exceeding ${ctx.otcFail.map((m) => m.label).join(", ") || "target MRLs"}) until a passing post-clearance laboratory retest confirms compliance.`,
        ]
      : [];

  const conditionalSteps = (
    [
      [
        !ctx.harvestDateVerified,
        "Upload or update Doc 05 (Harvest Batch Slip) with the explicit Planned Harvest Date so the 20-day MPEDA e-PHT window and any withdrawal timelines can be verified.",
      ],
      [
        ctx.hasTreatmentChronologyConflict,
        "Reconcile Doc 03 treatment application dates against the Doc 05 Planned Harvest Date before calculating withdrawal clearance.",
      ],
      [
        ctx.hasUnverifiedWdHold,
        "Confirm and update Doc 03 (Farm Input & Medicine Log) with the printed label withdrawal period for every antimicrobial treatment before clearing export.",
      ],
    ] as const
  )
    .filter(([include]) => include)
    .map(([, step]) => step);

  return {
    destination: {
      caseType: "hold_recertify",
      headline,
      eligibleMarketsLabel: isPanelOnly
        ? "NONE currently confirmed (incomplete Doc 04 laboratory panel)"
        : "NONE currently cleared (held pending verified dates / reconciled documents)",
      blockedMarketsLabel: isPanelOnly
        ? "USA (FDA), EU (EFSA), Japan (MHLW), China (GACC) — held pending complete panel"
        : "USA (FDA), EU (EFSA), Japan (MHLW), China (GACC) — held pending verification",
      explanation,
    },
    nextSteps: [
      `Hold harvest nets for ${audit.extracted.pondNumber} (${audit.lotId}) until ${!flags.allCoreResiduesPrinted ? "all four core residue analytes and " : ""}all pending verification checks clear.`,
      ...conditionalSteps,
      ...buildEphtSampleNextStep(audit, ctx, flags),
      ...(flags.hasCrossDocMismatch
        ? [
            "Correct and attest any mismatched Farm ID, Pond ID, Lot ID, or chronology records across the 5-document pack.",
          ]
        : []),
      ...(!flags.allCoreResiduesPrinted
        ? [
            "Supply the complete Doc 04 analytical table with explicit readings (numeric or ND) for Chloramphenicol, Nitrofurans, Malachite Green, and Oxytetracycline (replace Doc 04 in AquaGate with one single complete authoritative lab report).",
            ...otcFailNote,
          ]
        : []),
      "Re-upload the updated dossier into AquaGate before releasing the lot for packing or container booking.",
    ],
  };
}
