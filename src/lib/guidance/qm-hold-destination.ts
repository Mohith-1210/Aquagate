import type { QmBriefContext } from "@/lib/guidance/qm-findings-builder";
import { formatDateHuman, type QmDestinationGuidance } from "@/lib/guidance/qm-formatters";
import type { AuditRunResult } from "@/types/audit";

interface HoldEvaluationFlags {
  needsEphtOrRecordHold: boolean;
  allCoreResiduesPrinted: boolean;
  needsFreshEphtSampleOrCert: boolean;
  hasMissingHarvestOnlyWithIssueDate: boolean;
  hasCrossDocMismatch: boolean;
  hasGenericBlockedHold: boolean;
}

function resolveHoldHeadlineAndExplanation(
  ctx: QmBriefContext,
  flags: HoldEvaluationFlags
): { headline: string; explanation: string } {
  const isPanelOnly = !flags.needsEphtOrRecordHold && !flags.allCoreResiduesPrinted;
  const isCombined = flags.needsEphtOrRecordHold && !flags.allCoreResiduesPrinted;

  if (isPanelOnly) {
    return {
      headline: "Incomplete Residue Panel — Verify Unprinted Target Analytes Before Dispatch",
      explanation:
        "One or more core target analytes (Chloramphenicol, Nitrofurans, Malachite Green, Oxytetracycline) were not explicitly printed in extracted Doc 04 readings, while existing traceability and certificate metadata show no separate defect. Unreported analytes cannot be assumed Non-Detected; hold dispatch until all four core analytes are confirmed by replacing Doc 04 with one complete authoritative accredited MPEDA e-PHT lab report.",
    };
  }
  if (isCombined) {
    return {
      headline: "On Administrative Hold — Re-Certification & Complete Residue Panel Required",
      explanation:
        "No zero-tolerance CAA banned drug was found in the lot, but export clearance is blocked until missing Doc 04 core residue results (Chloramphenicol, Nitrofurans, Malachite Green, Oxytetracycline) and verified dates / reconciled traceability records are submitted.",
    };
  }
  if (flags.hasMissingHarvestOnlyWithIssueDate) {
    return {
      headline: "On Administrative Hold — Planned Harvest Date Missing in Doc 05",
      explanation: `No zero-tolerance CAA banned drug was found, and Doc 04 prints an e-PHT issue date (${ctx.issueText}), but Doc 05 omits the Planned Harvest Date. Hold dispatch until an attested Doc 05 harvest date is supplied to verify the 20-day validity window.`,
    };
  }
  if (ctx.hasUnverifiedWdHold) {
    return {
      headline: "On Hold — Confirm Documented Withdrawal Period in Doc 03",
      explanation:
        "Doc 03 records antimicrobial usage but omits a printed label withdrawal period. Estimated default withdrawal windows cannot authorize export clearance — submit an attested Doc 03 log with the documented withdrawal period before clearing any market.",
    };
  }
  if (ctx.hasPostWithdrawalSampleHold) {
    return {
      headline: `On Hold — Verified Post-Withdrawal Sample (${ctx.postWdCompleteText}+) Required`,
      explanation: `Antimicrobial withdrawal completed on ${ctx.postWdCompleteText}, but Doc 04 either sampled earlier or omits a verified Sample Collection Date confirming testing on or after ${ctx.postWdCompleteText}. A certificate issue date alone cannot verify post-withdrawal sampling — hold dispatch until a passing MPEDA e-PHT with Sample Collection Date >= ${ctx.postWdCompleteText} is submitted.`,
    };
  }
  if (ctx.hasTreatmentChronologyConflict) {
    return {
      headline: "On Administrative Hold — Treatment Chronology Conflict Requires Verification",
      explanation:
        "Doc 03 logs a treatment date after the planned Doc 05 harvest date, creating a withdrawal chronology conflict. Hold dispatch until treatment dates, harvest schedule, and MPEDA e-PHT records are verified.",
    };
  }
  if (ctx.hasUnverifiedHarvestWithTreatment) {
    return {
      headline: "On Administrative Hold — Verify Doc 05 Harvest Date & Withdrawal Window",
      explanation:
        "Doc 03 records medication usage, but Doc 05 omits an explicit planned harvest date. Hold dispatch until the actual planned harvest date and corresponding withdrawal clearance are verified.",
    };
  }
  return {
    headline: "On Administrative Hold — Re-Certification Required Before Dispatch",
    explanation:
      "No zero-tolerance CAA banned drug was found in the lot, but export clearance is blocked until an attested MPEDA e-PHT certificate (with verified issue date ≤20 days before harvest) and reconciled traceability documents are submitted.",
  };
}

function buildHoldCollectDateLabel(audit: AuditRunResult): string {
  const t = audit.safeHarvestTimeline;
  if (!t?.required) return "";
  const useWdDate =
    (t.activeTreatmentWithdrawalHold !== false && t.withdrawalCompleteDate > t.earliestSafeHarvestDate) ||
    t.activeTreatmentWithdrawalHold;
  return formatDateHuman(useWdDate ? t.withdrawalCompleteDate : t.earliestSafeHarvestDate);
}

function buildEphtSampleNextStep(
  audit: AuditRunResult,
  ctx: QmBriefContext,
  flags: HoldEvaluationFlags
): string[] {
  const needsStep =
    flags.needsFreshEphtSampleOrCert ||
    ctx.hasPostWithdrawalSampleHold ||
    flags.hasGenericBlockedHold ||
    (!flags.allCoreResiduesPrinted && Boolean(audit.safeHarvestTimeline?.required));
  if (!needsStep) return [];

  if (audit.safeHarvestTimeline?.required && !ctx.hasTreatmentChronologyConflict && ctx.harvestDateVerified) {
    const bookingDate = formatDateHuman(audit.safeHarvestTimeline.earliestEphtBookingDate);
    const collectDate = buildHoldCollectDateLabel(audit);
    const suffix = flags.needsFreshEphtSampleOrCert
      ? " (ensuring replacement certificate issue date is within 20 days prior to planned harvest)"
      : "";
    return [
      `Complete ${audit.safeHarvestTimeline.drugName} withdrawal/clearance first; reserve MPEDA e-PHT booking from ${bookingDate} and collect pond-side sample ONLY on or after ${collectDate}${suffix}.`,
    ];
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

export function buildHoldDestinationResult(
  audit: AuditRunResult,
  ctx: QmBriefContext,
  flags: HoldEvaluationFlags
): { destination: QmDestinationGuidance; nextSteps: string[] } {
  const isPanelOnly = !flags.needsEphtOrRecordHold && !flags.allCoreResiduesPrinted;
  const { headline, explanation } = resolveHoldHeadlineAndExplanation(ctx, flags);
  const otcFailNote =
    !flags.allCoreResiduesPrinted && (ctx.otcFail.length > 0 || ctx.sulfVal > 100)
      ? [
          `Retain destination holds on exceedances (${ctx.otcVal > 100 ? `Oxytetracycline ${ctx.otcVal.toFixed(1)} µg/kg` : `Sulfonamides ${ctx.sulfVal.toFixed(1)} µg/kg`} exceeding ${ctx.otcFail.map((m) => m.label).join(", ") || "target MRLs"}) until a passing post-clearance laboratory retest confirms compliance.`,
        ]
      : [];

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
      ...(!ctx.harvestDateVerified
        ? [
            "Upload or update Doc 05 (Harvest Batch Slip) with the explicit Planned Harvest Date so the 20-day MPEDA e-PHT window and any withdrawal timelines can be verified.",
          ]
        : []),
      ...(ctx.hasTreatmentChronologyConflict
        ? [
            "Reconcile Doc 03 treatment application dates against the Doc 05 Planned Harvest Date before calculating withdrawal clearance.",
          ]
        : []),
      ...(ctx.hasUnverifiedWdHold
        ? [
            "Confirm and update Doc 03 (Farm Input & Medicine Log) with the printed label withdrawal period for every antimicrobial treatment before clearing export.",
          ]
        : []),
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
