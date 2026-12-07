import { isCoreResiduePanelComplete } from "@/lib/compliance/compliance-engine";
import type { QmBriefContext } from "@/lib/guidance/qm-findings-builder";
import { formatDateHuman, formatTonnageMt, type QmDestinationGuidance } from "@/lib/guidance/qm-formatters";
import { buildHoldDestinationResult } from "@/lib/guidance/qm-hold-destination";
import type { AuditRunResult } from "@/types/audit";

function hasBannedSubstancePresent(audit: AuditRunResult, ctx: QmBriefContext): boolean {
  const agent2Flag = (audit.steps ?? []).some(
    (s) => s.id === "agent-2" && Boolean(s.toolOutput?.caaBannedDetected)
  );
  return Boolean(
    ctx.capVal > 0 ||
    ctx.nitroVal > 0 ||
    ctx.mgVal > 0 ||
    ctx.enroVal > 0 ||
    ctx.ciproVal > 0 ||
    ctx.capInput ||
    ctx.nitroInput ||
    ctx.mgInput ||
    ctx.enroInput ||
    ctx.otherBannedLab ||
    ctx.otherBannedInput ||
    agent2Flag
  );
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

function evaluateHoldConditionFlags(audit: AuditRunResult, ctx: QmBriefContext, passingCount: number) {
  const allCoreResiduesPrinted = isCoreResiduePanelComplete(audit.extracted);
  const { hasEphtHold, needsFreshEphtSampleOrCert, hasMissingHarvestOnlyWithIssueDate } =
    computeEphtHoldSignals(audit, ctx);
  const alert = audit.integrityAlert;
  const hasCrossDocMismatch = Boolean(alert?.detected) && (alert?.conflicts.length ?? 0) > 0;
  const hasGenericBlockedHold =
    audit.verdictStatus === "Blocked" &&
    [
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

function buildBannedDestinationResult(audit: AuditRunResult, ctx: QmBriefContext) {
  const bannedLabel =
    ctx.capInput?.name ??
    ctx.nitroInput?.name ??
    ctx.mgInput?.name ??
    ctx.enroInput?.name ??
    ctx.otherBannedInput?.name ??
    "banned feed/medicine premixes";
  return {
    destination: {
      caseType: "blocked_permanent" as const,
      headline: "NONE — 0 of 4 Markets Eligible (Permanent Export Block)",
      eligibleMarketsLabel: "NONE (USA, EU, Japan, and China are all BLOCKED)",
      blockedMarketsLabel: "USA (FDA), EU (EFSA), Japan (MHLW), China (GACC)",
      explanation: `Prohibited zero-tolerance substance under India's CAA June 2026 Order and all importing authorities. Shipping anywhere risks mandatory US FDA Import Alert (DWPE Red List) / EU RASFF border rejection (~₹${(audit.preventedLossInrCr || 1.14).toFixed(2)} Cr average container loss) and plant-wide export suspension. Waiting extra days cannot clear a zero-tolerance banned antibiotic.`,
    },
    nextSteps: [
      `Hold harvest nets immediately and cancel reefer container dispatch for Lot ${audit.lotId}.`,
      `Quarantine ${audit.extracted.pondNumber} — strictly DO NOT harvest for export or blend with clean ponds.`,
      `Log non-compliance under India CAA / MPEDA traceability rules and audit farm input supplier invoices (especially ${bannedLabel}).`,
      "Mandate full pond sanitation, verified drug-free inputs, and a fresh clean crop & 20-day MPEDA e-PHT cycle before any future export booking.",
    ],
  };
}

function buildClearedDestinationResult(audit: AuditRunResult, ctx: QmBriefContext) {
  const weightClause =
    audit.extracted.tonnageVerified === true
      ? ` for ${formatTonnageMt(audit.extracted.tonnageMt, true)}`
      : "";
  return {
    destination: {
      caseType: "cleared_all" as const,
      headline: ctx.legacyEphtUnknown
        ? "Saved Verdict: Export Ready (Legacy Record — Verify e-PHT Date Before Dispatch)"
        : "Eligible for All 4 Target Markets (USA, European Union, Japan & China)",
      eligibleMarketsLabel: ctx.legacyEphtUnknown
        ? "Saved as Passed: USA (FDA), EU (EFSA), Japan (MHLW), China (GACC) — verify e-PHT provenance"
        : "USA (FDA), EU (EFSA), Japan (MHLW), China (GACC)",
      blockedMarketsLabel: ctx.legacyEphtUnknown
        ? "None recorded in legacy snapshot (re-check e-PHT date provenance)"
        : "None (4 of 4 markets cleared)",
      explanation: ctx.legacyEphtUnknown
        ? "This saved legacy record lists all 4 markets as passed under its historical verdict, but it lacks strict Doc 04 e-PHT issue-date provenance flags (and/or verified harvest mass). Confirm the printed Doc 04 certificate issue date (<=20 days prior to harvest) before relying on this saved verdict to authorize dispatch."
        : ctx.traceabilityFullyVerified
          ? `All statutory MRLs, India CAA 75-drug zero-tolerance rules, cross-document traceability checks, and the 20-day MPEDA e-PHT validity window passed cleanly. Safe to authorize pond harvest nets and reefer dispatch${weightClause}.`
          : `All statutory MRLs, India CAA 75-drug zero-tolerance rules, and the 20-day MPEDA e-PHT validity window passed, and no conflicts were found among the available traceability claims (full cross-document pond/lot/species text coverage is incomplete — review traceability summary before dispatch)${weightClause}.`,
    },
    nextSteps: ctx.legacyEphtUnknown
      ? [
          `Confirm the original Doc 04 MPEDA e-PHT certificate confirms an issue date ≤20 days prior to ${ctx.harvestText} before authorizing harvest for ${audit.extracted.pondNumber} (${audit.lotId}).`,
          "Re-run this legacy dossier once in AquaGate to attach verified Doc 04 e-PHT date and weight provenance.",
          "Maintain sealed traceability labels from pond harvest crates through IQF / block-freezing packing lines once verified.",
        ]
      : [
          `Authorize harvest net deployment at ${audit.extracted.pondNumber} (${audit.lotId}) on ${ctx.harvestText}.`,
          `Attach this AquaGate Compliance Certificate (with SHA-256 integrity seal; obtain Quality Lead sign-off if required by buyer EIC pack) and MPEDA e-PHT (${audit.extracted.ephtCertId ?? "verified"}).`,
          "Maintain sealed traceability labels from pond harvest crates through IQF / block-freezing packing lines.",
        ],
  };
}

function buildAllMarketsHoldResult(audit: AuditRunResult, ctx: QmBriefContext) {
  const t = audit.safeHarvestTimeline!;
  const delayDays = t.daysShort;
  const safeDate = formatDateHuman(t.earliestSafeHarvestDate);
  const bookingText = formatDateHuman(t.earliestEphtBookingDate);
  const collectDate =
    t.withdrawalCompleteDate > t.earliestSafeHarvestDate
      ? t.withdrawalCompleteDate
      : t.earliestSafeHarvestDate;
  const collectText = formatDateHuman(collectDate);
  const heldList = audit.markets.map((m) => m.name).join(", ");

  let explanation = `Estimated residue clearance hold requires waiting ${delayDays} days until ${safeDate} followed by a passing post-withdrawal laboratory retest and fresh MPEDA e-PHT before harvest dispatch.`;
  if (ctx.hasVerifiedDocWithdrawal) {
    explanation = `Doc 03 confirms the ${t.withdrawalDays}-day ${t.drugName} withdrawal period does not complete until ${formatDateHuman(t.withdrawalCompleteDate)}. Shipment to all markets must hold ${delayDays} days until ${safeDate} and pass a post-withdrawal laboratory retest + fresh MPEDA e-PHT before export.`;
  } else if (ctx.hasInferredTimelineEstimate) {
    explanation =
      !ctx.appDateVerified && ctx.wdVerified
        ? `Doc 03 references ${t.drugName} with a printed ${t.withdrawalDays}-day withdrawal period, but the application date could not be extracted. Using a conservative estimated baseline, hold all markets ~${delayDays} days until ${safeDate} (or confirm the exact dosing date) and pass a post-withdrawal laboratory retest before dispatch.`
        : `Doc 03 references ${t.drugName} without complete date or withdrawal-period fields. Using conservative estimated defaults (${t.withdrawalDays}-day withdrawal), hold all markets ~${delayDays} days until ${safeDate} (or confirm exact Doc 03 dosing dates) and pass a post-withdrawal laboratory retest before dispatch.`;
  }

  const wdStep = ctx.hasVerifiedDocWithdrawal
    ? [
        `Complete the mandatory ${t.withdrawalDays}-day ${t.drugName} withdrawal ending ${formatDateHuman(t.withdrawalCompleteDate)}.`,
      ]
    : ctx.hasInferredTimelineEstimate
      ? [
          !ctx.appDateVerified && ctx.wdVerified
            ? `Verify the exact application date for ${t.drugName} in Doc 03 farm records (applying Doc 03's printed ${t.withdrawalDays}d withdrawal period).`
            : `Verify the exact ${!ctx.appDateVerified ? "application date and " : ""}label withdrawal period for ${t.drugName} in Doc 03 farm records (estimated default: ${t.withdrawalDays}d).`,
        ]
      : [];

  return {
    destination: {
      caseType: "partial_split" as const,
      headline: `Withdrawal Hold Required — Hold All Markets Until ${safeDate}`,
      eligibleMarketsLabel: ctx.hasVerifiedDocWithdrawal
        ? "NONE on planned date (mandatory antibiotic withdrawal incomplete)"
        : "NONE on planned date (pending confirmed withdrawal / clearance)",
      blockedMarketsLabel: `Held until ${safeDate}: ${heldList}`,
      explanation,
    },
    nextSteps: [
      `Hold pond harvest for ${audit.extracted.pondNumber} (${audit.lotId}) across all markets until ${ctx.hasInferredTimelineEstimate ? `Doc 03 dosing logs are verified (est. ${safeDate})` : `${safeDate} (${delayDays} days delay)`}.`,
      ...wdStep,
      `Reserve verification MPEDA e-PHT booking from ${bookingText}, with pond-side sample collection on or after withdrawal completion (${collectText}) before netting.`,
      "Authorize packing and export dispatch ONLY after passing post-withdrawal laboratory MRL retest and clean e-PHT clearance.",
    ],
  };
}

function formatSplitExplanation(
  audit: AuditRunResult,
  ctx: QmBriefContext,
  passNames: string[],
  blockNames: string[],
  safeDate: string
): string {
  const delayDays = audit.safeHarvestTimeline?.daysShort ?? 0;
  if (ctx.legacyEphtUnknown && passNames.length > 0) {
    return `Saved historical snapshot lists ${passNames.join(" and ")} as passing for ${ctx.harvestText}, while ${blockNames.join(" and ")} remain blocked — however this legacy record lacks strict Doc 04 e-PHT issue-date provenance. Confirm the printed Doc 04 certificate issue date (<=20 days prior to harvest) and obtain a passing retest for held buyers before dispatch.`;
  }
  const t = audit.safeHarvestTimeline;
  if (!t?.required) {
    return `For audited harvest date ${ctx.harvestText}, this lot satisfies ${passNames.join(" & ")} regulatory thresholds (re-validate if harvest date shifts), while ${blockNames.join(" & ")} remain blocked under stricter MRL / certificate rules until verified by passing lab re-testing.`;
  }
  if (passNames.length === 0) {
    return `Permitted antibiotic residue currently exceeds thresholds for all 4 markets (${blockNames.join(", ")}). Delay pond harvest by ${delayDays} days until ${safeDate}, then pass a fresh MPEDA e-PHT laboratory retest confirming residues are below statutory MRL limits before any dispatch.`;
  }
  if (!ctx.hasInferredTimelineEstimate) {
    return `For audited harvest date ${ctx.harvestText}, shipment clears ONLY ${passNames.join(" and ")} buyers (re-validate if planned harvest changes). ${blockNames.join(" and ")} orders must remain held: delay pond harvest by ${delayDays} days until ${safeDate} and keep ${blockNames.join(" / ")} shipments blocked until a passing post-withdrawal laboratory retest and fresh MPEDA e-PHT confirm residues below statutory MRL limits.`;
  }
  return !ctx.appDateVerified && ctx.wdVerified
    ? `For audited harvest date ${ctx.harvestText}, shipment clears ONLY ${passNames.join(" and ")} buyers (re-validate if planned harvest changes). ${blockNames.join(" and ")} orders must remain held until the Doc 03 dosing date is confirmed, harvest is delayed ~${delayDays} days until ${safeDate} (${t.withdrawalDays}d Doc 03 withdrawal from estimated baseline), AND a passing post-withdrawal lab retest + fresh MPEDA e-PHT verify residues below statutory MRL limits.`
    : `For audited harvest date ${ctx.harvestText}, shipment clears ONLY ${passNames.join(" and ")} buyers (re-validate if planned harvest changes). ${blockNames.join(" and ")} orders must remain held until Doc 03 dosing logs are confirmed, harvest is delayed ~${delayDays} days until ${safeDate} (est. ${t.withdrawalDays}d default withdrawal), AND a passing post-withdrawal lab retest + fresh MPEDA e-PHT verify residues below statutory MRL limits.`;
}

function formatSplitHeadline(
  passNames: string[],
  blockNames: string[],
  ctx: QmBriefContext,
  safeDate: string
): string {
  if (passNames.length === 0) return `Temporary Withdrawal Hold — No Markets Eligible Until ${safeDate}`;
  return ctx.legacyEphtUnknown
    ? `Saved Split-Market Record (${ctx.harvestText} · Verify e-PHT Date): ${passNames.join(" & ")} · Hold ${blockNames.join(" & ")}`
    : `Split-Market Eligibility (Planned ${ctx.harvestText}): ${passNames.join(" & ")} Clear · Hold ${blockNames.join(" & ")}`;
}

function formatSplitLeadStep(audit: AuditRunResult, ctx: QmBriefContext, passNames: string[]): string {
  if (passNames.length === 0) {
    return `Hold harvest nets for ${audit.extracted.pondNumber} (${audit.lotId}) until a passing lab retest verifies permitted residues below MRL limits.`;
  }
  return ctx.legacyEphtUnknown
    ? `Confirm the printed Doc 04 MPEDA e-PHT certificate issue date (<=20 days prior to planned harvest ${ctx.harvestText}) before relying on this saved verdict to dispatch Lot ${audit.lotId} to ${passNames.join(", ")}, or re-run the dossier in AquaGate.`
    : `Commercial decision (for planned harvest ${ctx.harvestText}): Route Lot ${audit.lotId} strictly to passing buyers (${passNames.join(", ")}) on that schedule, hold/re-validate if the harvest date changes, OR hold all harvest.`;
}

function formatSplitTimelineSteps(
  audit: AuditRunResult,
  ctx: QmBriefContext,
  passNames: string[],
  blockNames: string[],
  safeDate: string
): string[] {
  const t = audit.safeHarvestTimeline;
  if (!t?.required) {
    return [
      `Segregate export cartons and health certificates exclusively for approved destinations (${passNames.join(", ")}).`,
    ];
  }
  const blockList = blockNames.join(", ");
  let firstStep = `Hold blocked ${blockList} buyer orders ~${t.daysShort} days until ${safeDate} based on Doc 04 residue levels (no matching Doc 03 ${t.drugName} log extracted) and await clean laboratory MRL clearance.`;
  if (ctx.matchedTimelineInput && ctx.appDateVerified && ctx.wdVerified) {
    firstStep = `Delay pond harvest (for ${blockList} buyers) by ${t.daysShort} days until ${safeDate} (nominal ${t.withdrawalDays}d withdrawal ended ${formatDateHuman(t.withdrawalCompleteDate)}).`;
  } else if (ctx.hasInferredTimelineEstimate) {
    firstStep =
      !ctx.appDateVerified && ctx.wdVerified
        ? `Confirm exact ${t.drugName} treatment application date in Doc 03, and hold blocked ${blockList} orders until ${safeDate} (${t.withdrawalDays}d Doc 03 WD from est. baseline) and passing MRL retest.`
        : `Confirm exact ${t.drugName} ${!ctx.appDateVerified ? "treatment dates and " : ""}withdrawal period in Doc 03, and hold blocked ${blockList} orders until ${safeDate} (est. ${t.withdrawalDays}d default WD) and passing MRL retest.`;
  }
  return [
    firstStep,
    `Reserve verification MPEDA e-PHT booking from ${formatDateHuman(t.earliestEphtBookingDate)}, collect post-hold samples on or after ${safeDate}, and release held ${blockList} orders ONLY after passing laboratory MRL retest results.`,
  ];
}

function buildSplitMarketResult(
  audit: AuditRunResult,
  ctx: QmBriefContext,
  passing: AuditRunResult["markets"],
  blocked: AuditRunResult["markets"]
) {
  const passNames = passing.map((m) => m.name);
  const blockNames = blocked.map((m) => m.name);
  const passWithLimits =
    passing.length > 0
      ? passing.map((m) => `${m.name} (${m.limit})`).join(", ")
      : "NONE on planned date (awaiting withdrawal clearance)";
  const safeDate = audit.safeHarvestTimeline
    ? formatDateHuman(audit.safeHarvestTimeline.earliestSafeHarvestDate)
    : "after withdrawal completion";
  const eligibleMarketsLabel =
    passing.length > 0
      ? ctx.legacyEphtUnknown
        ? `Saved as Passed (verify e-PHT provenance): ${passWithLimits}`
        : `${passWithLimits} (scoped to ${ctx.harvestText})`
      : passWithLimits;

  return {
    destination: {
      caseType: "partial_split" as const,
      headline: formatSplitHeadline(passNames, blockNames, ctx, safeDate),
      eligibleMarketsLabel,
      blockedMarketsLabel: blocked.map((m) => `${m.name} (${m.limit})`).join(", "),
      explanation: formatSplitExplanation(audit, ctx, passNames, blockNames, safeDate),
    },
    nextSteps: [
      formatSplitLeadStep(audit, ctx, passNames),
      ...formatSplitTimelineSteps(audit, ctx, passNames, blockNames, safeDate),
      "Strictly isolate blocked buyer orders from split-eligible lots at cold-storage packing.",
    ],
  };
}

function shouldHoldAllMarketsForWithdrawal(
  audit: AuditRunResult,
  ctx: QmBriefContext,
  blockedCount: number
): boolean {
  const t = audit.safeHarvestTimeline;
  if (!t?.required) return false;
  if (t.activeTreatmentWithdrawalHold === true || blockedCount === 0) return true;
  return (
    t.activeTreatmentWithdrawalHold === undefined &&
    (ctx.hasVerifiedDocWithdrawal || ctx.hasInferredTimelineEstimate)
  );
}

/** Computes clear Quality Manager export routing (`Where Can This Lot Be Exported?`) and action steps. */
export function buildQmDestinationAndSteps(
  audit: AuditRunResult,
  ctx: QmBriefContext
): { destination: QmDestinationGuidance; nextSteps: string[] } {
  const passing = audit.markets.filter((m) => m.status === "Pass");
  const blocked = audit.markets.filter((m) => m.status !== "Pass");

  if (hasBannedSubstancePresent(audit, ctx)) return buildBannedDestinationResult(audit, ctx);

  const holdFlags = evaluateHoldConditionFlags(audit, ctx, passing.length);
  if (holdFlags.needsEphtOrRecordHold || !holdFlags.allCoreResiduesPrinted) {
    return buildHoldDestinationResult(audit, ctx, holdFlags);
  }
  if (
    passing.length === 4 &&
    audit.verdictStatus === "Export Ready" &&
    !audit.safeHarvestTimeline?.required
  ) {
    return buildClearedDestinationResult(audit, ctx);
  }
  if (shouldHoldAllMarketsForWithdrawal(audit, ctx, blocked.length) && audit.safeHarvestTimeline) {
    return buildAllMarketsHoldResult(audit, ctx);
  }
  return buildSplitMarketResult(audit, ctx, passing, blocked);
}
