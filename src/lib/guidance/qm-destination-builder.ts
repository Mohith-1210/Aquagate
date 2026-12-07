import { isCoreResiduePanelComplete } from "@/lib/compliance/compliance-engine";
import { formatDateHuman, formatTonnageMt, type QmDestinationGuidance } from "@/lib/guidance/qm-formatters";
import type { QmBriefContext } from "@/lib/guidance/qm-findings-builder";
import type { AuditRunResult } from "@/types/audit";

/** Computes clear Quality Manager export routing (`Where Can This Lot Be Exported?`) and action steps. */
export function buildQmDestinationAndSteps(
  audit: AuditRunResult,
  ctx: QmBriefContext
): { destination: QmDestinationGuidance; nextSteps: string[] } {
  const passing = audit.markets.filter((m) => m.status === "Pass");
  const blocked = audit.markets.filter((m) => m.status !== "Pass");
  const agent2BannedFlag = (audit.steps ?? []).some(
    (s) => s.id === "agent-2" && Boolean(s.toolOutput?.caaBannedDetected)
  );
  const hasBannedSubstance =
    ctx.capVal > 0 ||
    ctx.nitroVal > 0 ||
    ctx.mgVal > 0 ||
    ctx.enroVal > 0 ||
    ctx.ciproVal > 0 ||
    Boolean(
      ctx.capInput ||
      ctx.nitroInput ||
      ctx.mgInput ||
      ctx.enroInput ||
      ctx.otherBannedLab ||
      ctx.otherBannedInput ||
      agent2BannedFlag
    );

  const allCoreResiduesPrinted = isCoreResiduePanelComplete(audit.extracted);
  const unverifiedEphtForHold = !ctx.ephtIssueVerified && !ctx.legacyEphtUnknown;
  const hasMissingHarvestOnlyWithIssueDate = Boolean(
    !ctx.harvestDateVerified && Boolean(audit.extracted.ephtIssueDate?.trim()) && !ctx.legacyEphtUnknown
  );
  const needsFreshEphtSampleOrCert = Boolean(
    (!ctx.legacyEphtUnknown && ctx.ephtIssueVerified && (ctx.ephtAge > 20 || ctx.ephtAge < 0)) ||
    (ctx.legacyEphtUnknown && (ctx.ephtAge > 20 || ctx.ephtAge < 0)) ||
    (unverifiedEphtForHold && ctx.harvestDateVerified) ||
    (!ctx.harvestDateVerified && !Boolean(audit.extracted.ephtIssueDate?.trim()) && !ctx.legacyEphtUnknown)
  );
  const hasEphtHold = unverifiedEphtForHold || needsFreshEphtSampleOrCert;
  const hasCrossDocMismatch = Boolean(
    audit.integrityAlert?.detected && (audit.integrityAlert.conflicts?.length ?? 0) > 0
  );
  const hasGenericBlockedHold =
    audit.verdictStatus === "Blocked" &&
    allCoreResiduesPrinted &&
    !hasBannedSubstance &&
    !hasEphtHold &&
    !hasCrossDocMismatch &&
    !ctx.hasTreatmentChronologyConflict &&
    !ctx.hasUnverifiedHarvestWithTreatment;

  const needsEphtOrRecordHold =
    hasEphtHold ||
    !ctx.harvestDateVerified ||
    hasCrossDocMismatch ||
    ctx.hasTreatmentChronologyConflict ||
    ctx.hasUnverifiedHarvestWithTreatment ||
    ctx.hasUnverifiedWdHold ||
    ctx.hasPostWithdrawalSampleHold ||
    hasGenericBlockedHold ||
    (allCoreResiduesPrinted &&
      !audit.safeHarvestTimeline?.required &&
      ctx.otcFail.length === 0 &&
      passing.length === 0);

  if (hasBannedSubstance) {
    const bannedLabel =
      ctx.capInput?.name ??
      ctx.nitroInput?.name ??
      ctx.mgInput?.name ??
      ctx.enroInput?.name ??
      ctx.otherBannedInput?.name ??
      "banned feed/medicine premixes";
    return {
      destination: {
        caseType: "blocked_permanent",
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

  if (needsEphtOrRecordHold || !allCoreResiduesPrinted) {
    const isPanelOnly = !needsEphtOrRecordHold && !allCoreResiduesPrinted;
    const isCombinedPanelAndEpht = needsEphtOrRecordHold && !allCoreResiduesPrinted;
    const holdBookingDate = audit.safeHarvestTimeline?.required
      ? formatDateHuman(audit.safeHarvestTimeline.earliestEphtBookingDate)
      : "";
    const holdCollectDate = audit.safeHarvestTimeline?.required
      ? formatDateHuman(
          audit.safeHarvestTimeline.activeTreatmentWithdrawalHold !== false &&
            audit.safeHarvestTimeline.withdrawalCompleteDate >
              audit.safeHarvestTimeline.earliestSafeHarvestDate
            ? audit.safeHarvestTimeline.withdrawalCompleteDate
            : audit.safeHarvestTimeline.activeTreatmentWithdrawalHold
              ? audit.safeHarvestTimeline.withdrawalCompleteDate
              : audit.safeHarvestTimeline.earliestSafeHarvestDate
        )
      : "";

    return {
      destination: {
        caseType: "hold_recertify",
        headline: isPanelOnly
          ? "Incomplete Residue Panel — Verify Unprinted Target Analytes Before Dispatch"
          : isCombinedPanelAndEpht
            ? "On Administrative Hold — Re-Certification & Complete Residue Panel Required"
            : hasMissingHarvestOnlyWithIssueDate
              ? "On Administrative Hold — Planned Harvest Date Missing in Doc 05"
              : ctx.hasUnverifiedWdHold
                ? "On Hold — Confirm Documented Withdrawal Period in Doc 03"
                : ctx.hasPostWithdrawalSampleHold
                  ? `On Hold — Verified Post-Withdrawal Sample (${ctx.postWdCompleteText}+) Required`
                  : ctx.hasTreatmentChronologyConflict
                    ? "On Administrative Hold — Treatment Chronology Conflict Requires Verification"
                    : ctx.hasUnverifiedHarvestWithTreatment
                      ? "On Administrative Hold — Verify Doc 05 Harvest Date & Withdrawal Window"
                      : "On Administrative Hold — Re-Certification Required Before Dispatch",
        eligibleMarketsLabel: isPanelOnly
          ? "NONE currently confirmed (incomplete Doc 04 laboratory panel)"
          : "NONE currently cleared (held pending verified dates / reconciled documents)",
        blockedMarketsLabel: isPanelOnly
          ? "USA (FDA), EU (EFSA), Japan (MHLW), China (GACC) — held pending complete panel"
          : "USA (FDA), EU (EFSA), Japan (MHLW), China (GACC) — held pending verification",
        explanation: isPanelOnly
          ? "One or more core target analytes (Chloramphenicol, Nitrofurans, Malachite Green, Oxytetracycline) were not explicitly printed in extracted Doc 04 readings, while existing traceability and certificate metadata show no separate defect. Unreported analytes cannot be assumed Non-Detected; hold dispatch until all four core analytes are confirmed by replacing Doc 04 with one complete authoritative accredited MPEDA e-PHT lab report."
          : isCombinedPanelAndEpht
            ? "No zero-tolerance CAA banned drug was found in the lot, but export clearance is blocked until missing Doc 04 core residue results (Chloramphenicol, Nitrofurans, Malachite Green, Oxytetracycline) and verified dates / reconciled traceability records are submitted."
            : hasMissingHarvestOnlyWithIssueDate
              ? `No zero-tolerance CAA banned drug was found, and Doc 04 prints an e-PHT issue date (${ctx.issueText}), but Doc 05 omits the Planned Harvest Date. Hold dispatch until an attested Doc 05 harvest date is supplied to verify the 20-day validity window.`
              : ctx.hasUnverifiedWdHold
                ? "Doc 03 records antimicrobial usage but omits a printed label withdrawal period. Estimated default withdrawal windows cannot authorize export clearance — submit an attested Doc 03 log with the documented withdrawal period before clearing any market."
                : ctx.hasPostWithdrawalSampleHold
                  ? `Antimicrobial withdrawal completed on ${ctx.postWdCompleteText}, but Doc 04 either sampled earlier or omits a verified Sample Collection Date confirming testing on or after ${ctx.postWdCompleteText}. A certificate issue date alone cannot verify post-withdrawal sampling — hold dispatch until a passing MPEDA e-PHT with Sample Collection Date >= ${ctx.postWdCompleteText} is submitted.`
                  : ctx.hasTreatmentChronologyConflict
                    ? "Doc 03 logs a treatment date after the planned Doc 05 harvest date, creating a withdrawal chronology conflict. Hold dispatch until treatment dates, harvest schedule, and MPEDA e-PHT records are verified."
                    : ctx.hasUnverifiedHarvestWithTreatment
                      ? "Doc 03 records medication usage, but Doc 05 omits an explicit planned harvest date. Hold dispatch until the actual planned harvest date and corresponding withdrawal clearance are verified."
                      : "No zero-tolerance CAA banned drug was found in the lot, but export clearance is blocked until an attested MPEDA e-PHT certificate (with verified issue date ≤20 days before harvest) and reconciled traceability documents are submitted.",
      },
      nextSteps: [
        `Hold harvest nets for ${audit.extracted.pondNumber} (${audit.lotId}) until ${!allCoreResiduesPrinted ? "all four core residue analytes and " : ""}all pending verification checks clear.`,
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
        ...(needsFreshEphtSampleOrCert ||
        ctx.hasPostWithdrawalSampleHold ||
        hasGenericBlockedHold ||
        (!allCoreResiduesPrinted && Boolean(audit.safeHarvestTimeline?.required))
          ? audit.safeHarvestTimeline?.required &&
            !ctx.hasTreatmentChronologyConflict &&
            ctx.harvestDateVerified
            ? [
                `Complete ${audit.safeHarvestTimeline.drugName} withdrawal/clearance first; reserve MPEDA e-PHT booking from ${holdBookingDate} and collect pond-side sample ONLY on or after ${holdCollectDate}${needsFreshEphtSampleOrCert ? " (ensuring replacement certificate issue date is within 20 days prior to planned harvest)" : ""}.`,
              ]
            : ctx.hasPostWithdrawalSampleHold && needsFreshEphtSampleOrCert
              ? [
                  `Submit a passing MPEDA e-PHT report meeting BOTH requirements: a verified Sample Collection Date on or after ${ctx.postWdCompleteText} AND a certificate issue date within 20 days prior to planned harvest.`,
                ]
              : ctx.hasPostWithdrawalSampleHold
                ? [
                    `Submit a passing MPEDA e-PHT report with a verified Sample Collection Date on or after ${ctx.postWdCompleteText} (a certificate issue date alone without collection-date proof cannot clear a post-withdrawal hold).`,
                  ]
                : needsFreshEphtSampleOrCert || hasGenericBlockedHold
                  ? [
                      "Draw a fresh MPEDA e-PHT laboratory sample at pond-side (or provide the attested certificate showing issue date ≤20 days prior to planned harvest).",
                    ]
                  : []
          : []),
        ...(hasCrossDocMismatch
          ? [
              "Correct and attest any mismatched Farm ID, Pond ID, Lot ID, or chronology records across the 5-document pack.",
            ]
          : []),
        ...(!allCoreResiduesPrinted
          ? [
              "Supply the complete Doc 04 analytical table with explicit readings (numeric or ND) for Chloramphenicol, Nitrofurans, Malachite Green, and Oxytetracycline (replace Doc 04 in AquaGate with one single complete authoritative lab report).",
              ...(ctx.otcFail.length > 0 || ctx.sulfVal > 100
                ? [
                    `Retain destination holds on exceedances (${ctx.otcVal > 100 ? `Oxytetracycline ${ctx.otcVal.toFixed(1)} µg/kg` : `Sulfonamides ${ctx.sulfVal.toFixed(1)} µg/kg`} exceeding ${ctx.otcFail.map((m) => m.label).join(", ") || "target MRLs"}) until a passing post-clearance laboratory retest confirms compliance.`,
                  ]
                : []),
            ]
          : []),
        "Re-upload the updated dossier into AquaGate before releasing the lot for packing or container booking.",
      ],
    };
  }

  if (
    passing.length === 4 &&
    audit.verdictStatus === "Export Ready" &&
    !audit.safeHarvestTimeline?.required
  ) {
    const weightClause =
      audit.extracted.tonnageVerified === true
        ? ` for ${formatTonnageMt(audit.extracted.tonnageMt, true)}`
        : "";
    return {
      destination: {
        caseType: "cleared_all",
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

  const holdsAllMarketsForWithdrawal = Boolean(
    audit.safeHarvestTimeline?.required &&
    (audit.safeHarvestTimeline.activeTreatmentWithdrawalHold === true ||
      (audit.safeHarvestTimeline.activeTreatmentWithdrawalHold === undefined &&
        (ctx.hasVerifiedDocWithdrawal || ctx.hasInferredTimelineEstimate)) ||
      blocked.length === 0)
  );

  if (holdsAllMarketsForWithdrawal && audit.safeHarvestTimeline) {
    const delayDays = audit.safeHarvestTimeline.daysShort;
    const safeDate = formatDateHuman(audit.safeHarvestTimeline.earliestSafeHarvestDate);
    const bookingText = formatDateHuman(audit.safeHarvestTimeline.earliestEphtBookingDate);
    const collectOnOrAfter =
      audit.safeHarvestTimeline.withdrawalCompleteDate > audit.safeHarvestTimeline.earliestSafeHarvestDate
        ? audit.safeHarvestTimeline.withdrawalCompleteDate
        : audit.safeHarvestTimeline.earliestSafeHarvestDate;
    const collectText = formatDateHuman(collectOnOrAfter);
    const heldList = audit.markets.map((m) => m.name).join(", ");
    return {
      destination: {
        caseType: "partial_split",
        headline: `Withdrawal Hold Required — Hold All Markets Until ${safeDate}`,
        eligibleMarketsLabel: ctx.hasVerifiedDocWithdrawal
          ? "NONE on planned date (mandatory antibiotic withdrawal incomplete)"
          : "NONE on planned date (pending confirmed withdrawal / clearance)",
        blockedMarketsLabel: `Held until ${safeDate}: ${heldList}`,
        explanation: ctx.hasVerifiedDocWithdrawal
          ? `Doc 03 confirms the ${audit.safeHarvestTimeline.withdrawalDays}-day ${audit.safeHarvestTimeline.drugName} withdrawal period does not complete until ${formatDateHuman(audit.safeHarvestTimeline.withdrawalCompleteDate)}. Shipment to all markets must hold ${delayDays} days until ${safeDate} and pass a post-withdrawal laboratory retest + fresh MPEDA e-PHT before export.`
          : ctx.hasInferredTimelineEstimate
            ? !ctx.appDateVerified && ctx.wdVerified
              ? `Doc 03 references ${audit.safeHarvestTimeline.drugName} with a printed ${audit.safeHarvestTimeline.withdrawalDays}-day withdrawal period, but the application date could not be extracted. Using a conservative estimated baseline, hold all markets ~${delayDays} days until ${safeDate} (or confirm the exact dosing date) and pass a post-withdrawal laboratory retest before dispatch.`
              : `Doc 03 references ${audit.safeHarvestTimeline.drugName} without complete date or withdrawal-period fields. Using conservative estimated defaults (${audit.safeHarvestTimeline.withdrawalDays}-day withdrawal), hold all markets ~${delayDays} days until ${safeDate} (or confirm exact Doc 03 dosing dates) and pass a post-withdrawal laboratory retest before dispatch.`
            : `Estimated residue clearance hold requires waiting ${delayDays} days until ${safeDate} followed by a passing post-withdrawal laboratory retest and fresh MPEDA e-PHT before harvest dispatch.`,
      },
      nextSteps: [
        `Hold pond harvest for ${audit.extracted.pondNumber} (${audit.lotId}) across all markets until ${ctx.hasInferredTimelineEstimate ? `Doc 03 dosing logs are verified (est. ${safeDate})` : `${safeDate} (${delayDays} days delay)`}.`,
        ...(ctx.hasVerifiedDocWithdrawal
          ? [
              `Complete the mandatory ${audit.safeHarvestTimeline.withdrawalDays}-day ${audit.safeHarvestTimeline.drugName} withdrawal ending ${formatDateHuman(audit.safeHarvestTimeline.withdrawalCompleteDate)}.`,
            ]
          : ctx.hasInferredTimelineEstimate
            ? [
                !ctx.appDateVerified && ctx.wdVerified
                  ? `Verify the exact application date for ${audit.safeHarvestTimeline.drugName} in Doc 03 farm records (applying Doc 03's printed ${audit.safeHarvestTimeline.withdrawalDays}d withdrawal period).`
                  : `Verify the exact ${!ctx.appDateVerified ? "application date and " : ""}label withdrawal period for ${audit.safeHarvestTimeline.drugName} in Doc 03 farm records (estimated default: ${audit.safeHarvestTimeline.withdrawalDays}d).`,
              ]
            : []),
        `Reserve verification MPEDA e-PHT booking from ${bookingText}, with pond-side sample collection on or after withdrawal completion (${collectText}) before netting.`,
        "Authorize packing and export dispatch ONLY after passing post-withdrawal laboratory MRL retest and clean e-PHT clearance.",
      ],
    };
  }

  const passNames = passing.map((m) => m.name);
  const passWithLimits =
    passing.length > 0
      ? passing.map((m) => `${m.name} (${m.limit})`).join(", ")
      : "NONE on planned date (awaiting withdrawal clearance)";
  const blockNames = blocked.map((m) => m.name);
  const blockWithLimits = blocked.map((m) => `${m.name} (${m.limit})`).join(", ");
  const delayDays = audit.safeHarvestTimeline?.daysShort ?? 0;
  const safeDate = audit.safeHarvestTimeline
    ? formatDateHuman(audit.safeHarvestTimeline.earliestSafeHarvestDate)
    : "after withdrawal completion";

  return {
    destination: {
      caseType: "partial_split",
      headline:
        passing.length > 0
          ? ctx.legacyEphtUnknown
            ? `Saved Split-Market Record (${ctx.harvestText} · Verify e-PHT Date): ${passNames.join(" & ")} · Hold ${blockNames.join(" & ")}`
            : `Split-Market Eligibility (Planned ${ctx.harvestText}): ${passNames.join(" & ")} Clear · Hold ${blockNames.join(" & ")}`
          : `Temporary Withdrawal Hold — No Markets Eligible Until ${safeDate}`,
      eligibleMarketsLabel:
        passing.length > 0
          ? ctx.legacyEphtUnknown
            ? `Saved as Passed (verify e-PHT provenance): ${passWithLimits}`
            : `${passWithLimits} (scoped to ${ctx.harvestText})`
          : passWithLimits,
      blockedMarketsLabel: blockWithLimits,
      explanation:
        ctx.legacyEphtUnknown && passing.length > 0
          ? `Saved historical snapshot lists ${passNames.join(" and ")} as passing for ${ctx.harvestText}, while ${blockNames.join(" and ")} remain blocked — however this legacy record lacks strict Doc 04 e-PHT issue-date provenance. Confirm the printed Doc 04 certificate issue date (<=20 days prior to harvest) and obtain a passing retest for held buyers before dispatch.`
          : audit.safeHarvestTimeline?.required
            ? passing.length > 0
              ? ctx.hasInferredTimelineEstimate
                ? !ctx.appDateVerified && ctx.wdVerified
                  ? `For audited harvest date ${ctx.harvestText}, shipment clears ONLY ${passNames.join(" and ")} buyers (re-validate if planned harvest changes). ${blockNames.join(" and ")} orders must remain held until the Doc 03 dosing date is confirmed, harvest is delayed ~${delayDays} days until ${safeDate} (${audit.safeHarvestTimeline.withdrawalDays}d Doc 03 withdrawal from estimated baseline), AND a passing post-withdrawal lab retest + fresh MPEDA e-PHT verify residues below statutory MRL limits.`
                  : `For audited harvest date ${ctx.harvestText}, shipment clears ONLY ${passNames.join(" and ")} buyers (re-validate if planned harvest changes). ${blockNames.join(" and ")} orders must remain held until Doc 03 dosing logs are confirmed, harvest is delayed ~${delayDays} days until ${safeDate} (est. ${audit.safeHarvestTimeline.withdrawalDays}d default withdrawal), AND a passing post-withdrawal lab retest + fresh MPEDA e-PHT verify residues below statutory MRL limits.`
                : `For audited harvest date ${ctx.harvestText}, shipment clears ONLY ${passNames.join(" and ")} buyers (re-validate if planned harvest changes). ${blockNames.join(" and ")} orders must remain held: delay pond harvest by ${delayDays} days until ${safeDate} and keep ${blockNames.join(" / ")} shipments blocked until a passing post-withdrawal laboratory retest and fresh MPEDA e-PHT confirm residues below statutory MRL limits.`
              : `Permitted antibiotic residue currently exceeds thresholds for all 4 markets (${blockNames.join(", ")}). Delay pond harvest by ${delayDays} days until ${safeDate}, then pass a fresh MPEDA e-PHT laboratory retest confirming residues are below statutory MRL limits before any dispatch.`
            : `For audited harvest date ${ctx.harvestText}, this lot satisfies ${passNames.join(" & ")} regulatory thresholds (re-validate if harvest date shifts), while ${blockNames.join(" & ")} remain blocked under stricter MRL / certificate rules until verified by passing lab re-testing.`,
    },
    nextSteps: [
      passing.length > 0
        ? ctx.legacyEphtUnknown
          ? `Confirm the printed Doc 04 MPEDA e-PHT certificate issue date (<=20 days prior to planned harvest ${ctx.harvestText}) before relying on this saved verdict to dispatch Lot ${audit.lotId} to ${passNames.join(", ")}, or re-run the dossier in AquaGate.`
          : `Commercial decision (for planned harvest ${ctx.harvestText}): Route Lot ${audit.lotId} strictly to passing buyers (${passNames.join(", ")}) on that schedule, hold/re-validate if the harvest date changes, OR hold all harvest.`
        : `Hold harvest nets for ${audit.extracted.pondNumber} (${audit.lotId}) until a passing lab retest verifies permitted residues below MRL limits.`,
      ...(audit.safeHarvestTimeline?.required
        ? [
            ctx.matchedTimelineInput && ctx.appDateVerified && ctx.wdVerified
              ? `Delay pond harvest (for ${blockNames.join(", ")} buyers) by ${delayDays} days until ${safeDate} (nominal ${audit.safeHarvestTimeline.withdrawalDays}d withdrawal ended ${formatDateHuman(audit.safeHarvestTimeline.withdrawalCompleteDate)}).`
              : ctx.hasInferredTimelineEstimate
                ? !ctx.appDateVerified && ctx.wdVerified
                  ? `Confirm exact ${audit.safeHarvestTimeline.drugName} treatment application date in Doc 03, and hold blocked ${blockNames.join(", ")} orders until ${safeDate} (${audit.safeHarvestTimeline.withdrawalDays}d Doc 03 WD from est. baseline) and passing MRL retest.`
                  : `Confirm exact ${audit.safeHarvestTimeline.drugName} ${!ctx.appDateVerified ? "treatment dates and " : ""}withdrawal period in Doc 03, and hold blocked ${blockNames.join(", ")} orders until ${safeDate} (est. ${audit.safeHarvestTimeline.withdrawalDays}d default WD) and passing MRL retest.`
                : `Hold blocked ${blockNames.join(", ")} buyer orders ~${delayDays} days until ${safeDate} based on Doc 04 residue levels (no matching Doc 03 ${audit.safeHarvestTimeline.drugName} log extracted) and await clean laboratory MRL clearance.`,
            `Reserve verification MPEDA e-PHT booking from ${formatDateHuman(audit.safeHarvestTimeline.earliestEphtBookingDate)}, collect post-hold samples on or after ${safeDate}, and release held ${blockNames.join(", ")} orders ONLY after passing laboratory MRL retest results.`,
          ]
        : [
            `Segregate export cartons and health certificates exclusively for approved destinations (${passNames.join(", ")}).`,
          ]),
      "Strictly isolate blocked buyer orders from split-eligible lots at cold-storage packing.",
    ],
  };
}
