import { isCoreResiduePanelComplete } from "@/lib/compliance-engine";
import { addDaysIso, diffCalendarDays } from "@/lib/deterministic-parser";
import type { AuditRunResult } from "@/types/audit";

export interface QmFindingItem {
  title: string;
  detail: string;
  severity: "critical" | "warning" | "ok";
}

export interface QmDestinationGuidance {
  caseType: "cleared_all" | "partial_split" | "hold_recertify" | "blocked_permanent";
  headline: string;
  eligibleMarketsLabel: string;
  blockedMarketsLabel: string;
  explanation: string;
}

export interface QualityManagerBrief {
  findings: QmFindingItem[];
  destination: QmDestinationGuidance;
  nextSteps: string[];
}

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/** Formats YYYY-MM-DD cleanly into `12 Nov 2026` while leaving unparsed strings intact. */
export function formatDateHuman(isoDate: string | undefined | null): string {
  if (!isoDate) return "N/A";
  const m = isoDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate.trim();
  const monIdx = Number(m[2]) - 1;
  if (monIdx < 0 || monIdx >= SHORT_MONTHS.length) return isoDate.trim();
  const mon = SHORT_MONTHS.at(monIdx);
  if (!mon) return isoDate.trim();
  return `${m[3]} ${mon} ${m[1]}`;
}

/** Formats tonnage preserving exact fractional MT decimals (`4.857 MT`), `.0` integers (`4.0 MT`), or `Unverified`. */
export function formatTonnageMt(tonnageMt: number, verified?: boolean): string {
  if (verified !== true || !Number.isFinite(tonnageMt) || tonnageMt <= 0) return "Unverified";
  return Number.isInteger(tonnageMt) ? `${tonnageMt.toFixed(1)} MT` : `${tonnageMt} MT`;
}

/** Detects legacy stored audits saved before `ephtIssueDateVerified` provenance tracking existed. */
export function isLegacyEphtProvenanceUnknown(audit: AuditRunResult): boolean {
  return (
    audit.extracted.harvestDateVerified !== false &&
    audit.extracted.ephtIssueDateVerified === undefined &&
    Boolean(audit.extracted.ephtIssueDate?.trim() || audit.extracted.ePhtAgeDays >= 0)
  );
}

/** Shared single-source-of-truth policy for MPEDA e-PHT issue-date verification (unknown provenance cannot pass). */
export function hasVerifiedEphtIssueDate(audit: AuditRunResult): boolean {
  return (
    audit.extracted.harvestDateVerified !== false &&
    audit.extracted.ephtIssueDateVerified === true &&
    Boolean(audit.extracted.ephtIssueDate?.trim() || audit.extracted.ePhtAgeDays >= 0)
  );
}

function getLabValue(audit: AuditRunResult, key: string): number {
  const hit = audit.extracted.labAnalytesUgKg.find((a) => a.key === key);
  if (hit) return hit.measuredUgKg;
  if (key === "nitrofurans") {
    return audit.extracted.labAnalytesUgKg.find((a) => a.key === "aoz")?.measuredUgKg ?? 0;
  }
  return 0;
}

function findMatchingInput(audit: AuditRunResult, needle: RegExp) {
  return audit.extracted.inputsUsed.find((entry) => needle.test(entry.name));
}

/**
 * Generates plain-English Quality Manager findings, destination routing, and operational
 * next steps shared identically between the /audit UI and the downloadable jsPDF report.
 */
export function buildQualityManagerBrief(audit: AuditRunResult): QualityManagerBrief {
  const findings: QmFindingItem[] = [];

  const capVal = getLabValue(audit, "chloramphenicol");
  const nitroVal = getLabValue(audit, "nitrofurans");
  const mgVal = getLabValue(audit, "malachite_green");
  const otcVal = getLabValue(audit, "oxytetracycline");
  const enroVal = getLabValue(audit, "enrofloxacin");
  const ciproVal = getLabValue(audit, "ciprofloxacin");
  const sulfVal = getLabValue(audit, "sulfonamides");

  const capInput = findMatchingInput(audit, /chloramphenicol|chloram-?vet/i);
  const nitroInput = findMatchingInput(audit, /nitrofuran|furazolidone|aoz|amoz/i);
  const mgInput = findMatchingInput(audit, /malachite/i);
  const enroInput = findMatchingInput(audit, /enrofloxacin|ciprofloxacin/i);

  // 1. Prohibited zero-tolerance substances
  if (capVal > 0 || capInput) {
    const srcParts: string[] = [];
    if (capVal > 0) srcParts.push("Doc 04 Lab Report");
    if (capInput) srcParts.push("Doc 03 Input Log");
    const labPhrase =
      capVal > 0
        ? `Chloramphenicol measured at ${capVal.toFixed(2)} µg/kg`
        : "Chloramphenicol-containing product logged in farm medicine register";
    const inputPhrase = capInput
      ? `${capVal > 0 ? ", corroborated by " : " "}unregistered input entry logged ${
          capInput.applicationDateVerified === true && capInput.applicationDate
            ? `on ${formatDateHuman(capInput.applicationDate)}`
            : "(application date unverified)"
        } (${capInput.name})`
      : "";
    const euClause =
      capVal > 0.15
        ? " and exceeds EU RPA (0.15 µg/kg) as well as USA, Japan, and China zero-tolerance limits"
        : capVal > 0
          ? " (within EU RPA 0.15 µg/kg, but fails India CAA zero tolerance and USA, Japan, and China 0.00 ND limits)"
          : " in violation of India CAA Prohibition Order (June 3, 2026 — zero tolerance)";
    findings.push({
      title: `Banned Antibiotic Detected (${srcParts.join(" & ")})`,
      detail: `${labPhrase}${inputPhrase}. Violates India CAA Prohibition Order (June 3, 2026 — zero tolerance)${euClause}.`,
      severity: "critical",
    });
  }

  if (nitroVal > 0 || nitroInput) {
    const srcParts: string[] = [];
    if (nitroVal > 0) srcParts.push("Doc 04 Lab Report");
    if (nitroInput) srcParts.push("Doc 03 Input Log");
    const nitroInputText = nitroInput
      ? nitroInput.applicationDateVerified === true && nitroInput.applicationDate
        ? `Banned nitrofuran input (${nitroInput.name}) logged on ${formatDateHuman(nitroInput.applicationDate)}`
        : `Banned nitrofuran input (${nitroInput.name}) logged (application date unverified)`
      : "";
    findings.push({
      title: `Banned Nitrofuran Metabolites Detected (${srcParts.join(" & ")})`,
      detail: `${nitroVal > 0 ? `Nitrofurans (AOZ/AMOZ/AHD/SEM) measured at ${nitroVal.toFixed(2)} µg/kg` : nitroInputText}. Prohibited by India CAA June 2026 Order and fails USA/Japan/China zero tolerance${nitroVal > 0.5 ? " and EU RPA (0.50 µg/kg)" : ""}.`,
      severity: "critical",
    });
  }

  if (mgVal > 0 || mgInput) {
    const mgInputText = mgInput
      ? mgInput.applicationDateVerified === true && mgInput.applicationDate
        ? `Prohibited dye (${mgInput.name}) recorded on ${formatDateHuman(mgInput.applicationDate)}`
        : `Prohibited dye (${mgInput.name}) recorded (application date unverified)`
      : "";
    findings.push({
      title: "Banned Triphenylmethane Dye Detected (Malachite Green / LMG)",
      detail: `${mgVal > 0 ? `Malachite Green / LMG measured at ${mgVal.toFixed(2)} µg/kg` : mgInputText}. Strictly banned in aquaculture under India CAA and major export authorities.`,
      severity: "critical",
    });
  }

  if (enroVal > 0 || ciproVal > 0 || enroInput) {
    const qVal = Math.max(enroVal, ciproVal);
    findings.push({
      title: "Prohibited Fluoroquinolone Detected (Enrofloxacin / Ciprofloxacin)",
      detail: `${qVal > 0 ? `Fluoroquinolone residue measured at ${qVal.toFixed(2)} µg/kg` : `Prohibited fluoroquinolone (${enroInput?.name}) logged`}. Violates India CAA ban and international export import alerts.`,
      severity: "critical",
    });
  }

  if (sulfVal > 0) {
    findings.push({
      title: "Sulfonamide Residue Detected (Doc 04 Lab Report)",
      detail: `Sulfonamides measured at ${sulfVal.toFixed(1)} µg/kg. Evaluate buyer MRL tolerances and withdrawal logs before packing.`,
      severity: sulfVal > 100 ? "critical" : "warning",
    });
  }

  // 2. Permitted Oxytetracycline numeric MRL evaluation & separate withdrawal timeline check
  const otcMarkets = [
    { label: "USA", limit: 2000 },
    { label: "Japan", limit: 200 },
    { label: "EU", limit: 100 },
    { label: "China", limit: 100 },
  ] as const;
  const otcPass = otcMarkets.filter((m) => otcVal <= m.limit);
  const otcFail = otcMarkets.filter((m) => otcVal > m.limit);

  const harvestDateVerified =
    audit.extracted.harvestDateVerified !== false && Boolean(audit.extracted.harvestDate?.trim());

  if (otcVal > 0) {
    if (otcFail.length > 0) {
      const passPhrase =
        otcPass.length > 0
          ? `Compliant for ${otcPass.map((m) => `${m.label} (≤${m.limit} µg/kg)`).join(" and ")}, but exceeds`
          : "Exceeds all market thresholds for";
      const failPhrase = otcFail.map((m) => `${m.label} (${m.limit} µg/kg)`).join(" and ");
      const reportedOnClause =
        hasVerifiedEphtIssueDate(audit) && audit.extracted.ephtIssueDate
          ? ` (reported ${formatDateHuman(audit.extracted.ephtIssueDate)} in Doc 04)`
          : " in Doc 04 Lab Report";
      const harvestRefClause = harvestDateVerified
        ? ` for planned harvest ${formatDateHuman(audit.extracted.harvestDate)}`
        : "";
      findings.push({
        title: `Oxytetracycline Exceeds ${otcFail.map((m) => m.label).join(" / ")} MRL (Doc 04 Lab Report)`,
        detail: `Oxytetracycline measured at ${otcVal.toFixed(1)} µg/kg${reportedOnClause}${harvestRefClause}. ${passPhrase} ${failPhrase}.`,
        severity: otcPass.length === 0 ? "critical" : "warning",
      });
    } else {
      findings.push({
        title: "Permitted Residue Within All Market Limits (Doc 04 Lab Report)",
        detail: `Oxytetracycline measured at ${otcVal.toFixed(1)} µg/kg — at or below USA (2000 µg/kg), EU (100 µg/kg), Japan (200 µg/kg), and China (100 µg/kg) thresholds.`,
        severity: "ok",
      });
    }
  } else if (findings.length === 0) {
    const legacyProvenanceUnconfirmed = audit.extracted.ephtIssueDateVerified === undefined;
    const coreRequirements = [
      { keys: ["chloramphenicol"], label: "Chloramphenicol" },
      { keys: ["nitrofurans", "aoz", "amoz", "ahd", "sem"], label: "Nitrofurans" },
      { keys: ["malachite_green"], label: "Malachite Green" },
      { keys: ["oxytetracycline"], label: "Oxytetracycline" },
    ];
    const printedNd = legacyProvenanceUnconfirmed
      ? []
      : coreRequirements
          .filter((req) =>
            audit.extracted.labAnalytesUgKg.some(
              (a) => req.keys.includes(a.key) && a.explicitlyPrinted === true && a.measuredUgKg === 0
            )
          )
          .map((req) => req.label);
    const missingCoreAnalytes = legacyProvenanceUnconfirmed
      ? coreRequirements.map((req) => req.label)
      : coreRequirements
          .filter(
            (req) =>
              !audit.extracted.labAnalytesUgKg.some(
                (a) => req.keys.includes(a.key) && (a.explicitlyPrinted === true || a.measuredUgKg > 0)
              )
          )
          .map((req) => req.label);

    if (legacyProvenanceUnconfirmed) {
      findings.push({
        title: "Legacy Residue Screen — Strict Printed-State Provenance Unconfirmed",
        detail:
          "Saved 0.00 µg/kg analyte entries on this legacy audit predate strict Doc 04 printed-state verification flags; re-run the dossier in AquaGate to confirm all target residues directly from the lab report.",
        severity: "warning",
      });
    } else if (printedNd.length > 0) {
      findings.push({
        title:
          missingCoreAnalytes.length > 0
            ? "Partial Residue Screen — Incomplete Panel (Doc 04 Lab Report)"
            : "Clean Antibiotic Residue Screen (Doc 04 Lab Report)",
        detail: `Tested Non-Detected (0.00 µg/kg) on Doc 04: ${printedNd.join(", ")}.${missingCoreAnalytes.length > 0 ? ` Missing core target analytes not verified from extracted lab rows: ${missingCoreAnalytes.join(", ")}.` : ""}`,
        severity: missingCoreAnalytes.length > 0 ? "warning" : "ok",
      });
    } else {
      findings.push({
        title: "No Explicit Residue Readings Confirmed (Doc 04 Lab Report)",
        detail:
          "No explicitly printed analyte values were verified from Doc 04 text; review the source laboratory report directly.",
        severity: "warning",
      });
    }
  }

  const matchedTimelineInput = audit.safeHarvestTimeline
    ? audit.extracted.inputsUsed.find(
        (inp) =>
          inp.name.toLowerCase() === audit.safeHarvestTimeline?.drugName.toLowerCase() &&
          inp.applicationDate === audit.safeHarvestTimeline?.drugAppliedDate &&
          inp.withdrawalDays === audit.safeHarvestTimeline?.withdrawalDays &&
          (!audit.safeHarvestTimeline.dosage || inp.dosage === audit.safeHarvestTimeline.dosage)
      ) ??
      audit.extracted.inputsUsed
        .filter(
          (inp) =>
            inp.name.toLowerCase() === audit.safeHarvestTimeline?.drugName.toLowerCase() &&
            inp.applicationDate === audit.safeHarvestTimeline?.drugAppliedDate
        )
        .sort((a, b) => (b.withdrawalDays ?? 0) - (a.withdrawalDays ?? 0))[0] ??
      audit.extracted.inputsUsed.find(
        (inp) => inp.name.toLowerCase() === audit.safeHarvestTimeline?.drugName.toLowerCase()
      )
    : undefined;
  const permittedInputs = audit.extracted.inputsUsed.filter(
    (inp) => !/chloramphenicol|nitrofuran|furazolidone|malachite|enrofloxacin|ciprofloxacin/i.test(inp.name)
  );
  const appDateVerified = Boolean(
    matchedTimelineInput &&
      (audit.safeHarvestTimeline?.drugAppliedDateVerified ?? matchedTimelineInput.applicationDateVerified) ===
        true &&
      Boolean(matchedTimelineInput.applicationDate?.trim())
  );
  const wdVerified = Boolean(
    matchedTimelineInput &&
      (audit.safeHarvestTimeline?.withdrawalDaysVerified ?? matchedTimelineInput.withdrawalDaysVerified) !== false &&
      Boolean(matchedTimelineInput.withdrawalDays && matchedTimelineInput.withdrawalDays < 999)
  );
  const documentedWdDays =
    matchedTimelineInput?.withdrawalDays && matchedTimelineInput.withdrawalDays < 999
      ? matchedTimelineInput.withdrawalDays
      : audit.safeHarvestTimeline?.withdrawalDays ?? 0;
  const documentedElapsedDays =
    harvestDateVerified && appDateVerified && matchedTimelineInput?.applicationDate
      ? diffCalendarDays(audit.extracted.harvestDate, matchedTimelineInput.applicationDate)
      : 0;

  const chronologyConflictInputs = harvestDateVerified
    ? audit.extracted.inputsUsed.filter((inp) => {
        if (inp.applicationDateVerified === false || !inp.applicationDate?.trim()) return false;
        return diffCalendarDays(audit.extracted.harvestDate, inp.applicationDate) < 0;
      })
    : [];
  const integrityHasTreatmentConflict = (audit.integrityAlert?.conflicts ?? []).some((c) =>
    c.field.toLowerCase().includes("treatment chronology")
  );
  const hasTreatmentChronologyConflict =
    chronologyConflictInputs.length > 0 || integrityHasTreatmentConflict;

  const hasVerifiedDocWithdrawal = Boolean(
    audit.safeHarvestTimeline?.required &&
      matchedTimelineInput &&
      harvestDateVerified &&
      appDateVerified &&
      wdVerified &&
      documentedElapsedDays >= 0 &&
      documentedWdDays > 0 &&
      documentedElapsedDays < documentedWdDays
  );
  const hasInferredTimelineEstimate = Boolean(
    audit.safeHarvestTimeline?.required && matchedTimelineInput && (!appDateVerified || !wdVerified)
  );
  const hasUnverifiedHarvestWithTreatment = Boolean(
    !harvestDateVerified && (permittedInputs.length > 0 || audit.safeHarvestTimeline?.required)
  );

  if (!integrityHasTreatmentConflict) {
    for (const conflictInp of chronologyConflictInputs) {
      const daysAfter = Math.abs(
        diffCalendarDays(audit.extracted.harvestDate, conflictInp.applicationDate)
      );
      findings.push({
        title: `Treatment Date Chronology Conflict (${conflictInp.name} · Doc 03 vs Doc 05)`,
        detail: `Doc 03 treatment logged on ${formatDateHuman(conflictInp.applicationDate)} follows planned harvest (${formatDateHuman(audit.extracted.harvestDate)}) by ${daysAfter} days. Re-verify treatment and harvest logs before packing.`,
        severity: "critical",
      });
    }
  }

  if (hasUnverifiedHarvestWithTreatment) {
    const sampleInp = matchedTimelineInput ?? permittedInputs[0];
    findings.push({
      title: `Withdrawal Clearance Pending Harvest Date Verification (${sampleInp?.name ?? audit.safeHarvestTimeline?.drugName ?? "Medication"} · Doc 03 vs Doc 05)`,
      detail: `Doc 03 logs ${sampleInp?.name ?? "medication"}${sampleInp && sampleInp.applicationDateVerified === true && sampleInp.applicationDate ? ` on ${formatDateHuman(sampleInp.applicationDate)}` : " (application date unverified)"}, but Doc 05 has no verified planned harvest date. Elapsed withdrawal days cannot be confirmed against an assumed audit date.`,
      severity: "warning",
    });
  } else if (!hasTreatmentChronologyConflict && audit.safeHarvestTimeline?.required) {
    if (hasVerifiedDocWithdrawal) {
      findings.push({
        title: `Withdrawal Window Incomplete (${audit.safeHarvestTimeline.drugName} · Doc 03 Input Log)`,
        detail: `Applied ${formatDateHuman(audit.safeHarvestTimeline.drugAppliedDate)} with a ${audit.safeHarvestTimeline.withdrawalDays}-day statutory withdrawal completing ${formatDateHuman(audit.safeHarvestTimeline.withdrawalCompleteDate)}; planned harvest (${formatDateHuman(audit.safeHarvestTimeline.plannedHarvestDate)}) is ${audit.safeHarvestTimeline.daysShort} days early.`,
        severity: "warning",
      });
    } else if (hasInferredTimelineEstimate && matchedTimelineInput) {
      const missingParts = [
        !appDateVerified ? "application date" : null,
        !wdVerified ? "withdrawal period" : null,
      ]
        .filter(Boolean)
        .join(" and ");
      const missingTag =
        !appDateVerified && !wdVerified
          ? "Confirm Doc 03 Dates/WD"
          : !appDateVerified
            ? "Confirm Doc 03 Application Date"
            : "Confirm Doc 03 Withdrawal Period";
      const wdBasisPhrase =
        !appDateVerified && wdVerified
          ? `${audit.safeHarvestTimeline.withdrawalDays}-day Doc 03 withdrawal period from estimated application baseline`
          : `${audit.safeHarvestTimeline.withdrawalDays}-day default withdrawal`;
      findings.push({
        title: `Estimated Withdrawal Hold (${audit.safeHarvestTimeline.drugName} · ${missingTag})`,
        detail: `Doc 03 references ${audit.safeHarvestTimeline.drugName}, but the exact ${missingParts} could not be extracted. Using conservative estimate (${wdBasisPhrase}, hold ${audit.safeHarvestTimeline.daysShort} days until ${formatDateHuman(audit.safeHarvestTimeline.earliestSafeHarvestDate)}) — confirm missing Doc 03 values before clearing harvest.`,
        severity: "warning",
      });
    } else if (matchedTimelineInput) {
      findings.push({
        title: `Post-Withdrawal Residue Clearance Hold (${audit.safeHarvestTimeline.drugName} · Docs 03 & 04)`,
        detail: `Doc 03 treatment${matchedTimelineInput.applicationDateVerified === true && matchedTimelineInput.applicationDate ? ` logged on ${formatDateHuman(matchedTimelineInput.applicationDate)}` : " (application date unverified)"} completed its ${documentedWdDays}-day nominal withdrawal before ${formatDateHuman(audit.extracted.harvestDate)}, but Doc 04 residues still require a ${audit.safeHarvestTimeline.daysShort}-day hold until ${formatDateHuman(audit.safeHarvestTimeline.earliestSafeHarvestDate)} before re-testing.`,
        severity: "warning",
      });
    } else {
      findings.push({
        title: `Residue-Based Withdrawal Hold Estimate (${audit.safeHarvestTimeline.drugName} · Doc 04 Lab Report)`,
        detail: `No matching ${audit.safeHarvestTimeline.drugName} treatment row was extracted from Doc 03; based on Doc 04 residue levels, a conservative ${audit.safeHarvestTimeline.daysShort}-day harvest hold until ${formatDateHuman(audit.safeHarvestTimeline.earliestSafeHarvestDate)} is estimated before re-testing.`,
        severity: "warning",
      });
    }
  }

  // 3. MPEDA e-PHT Validity Window (Doc 04 vs Doc 05) — strict provenance check
  const ephtAge = audit.extracted.ePhtAgeDays;
  const ephtIssueVerified = hasVerifiedEphtIssueDate(audit);
  const legacyEphtUnknown = isLegacyEphtProvenanceUnknown(audit);
  const issueText = formatDateHuman(audit.extracted.ephtIssueDate);
  const harvestText = formatDateHuman(audit.extracted.harvestDate);

  if (!ephtIssueVerified && !legacyEphtUnknown) {
    if (!harvestDateVerified && Boolean(audit.extracted.ephtIssueDate?.trim())) {
      findings.push({
        title: "Planned Harvest Date Missing — e-PHT Window Unverifiable (Doc 05 vs Doc 04)",
        detail: `Doc 04 prints MPEDA e-PHT issue date ${issueText}, but Doc 05 omits the planned harvest date — MPEDA's 20-day validity window cannot be confirmed.`,
        severity: "critical",
      });
    } else if (!harvestDateVerified) {
      findings.push({
        title: "Planned Harvest & e-PHT Issue Dates Unverified (Docs 04 & 05)",
        detail:
          "Neither a verified Doc 05 planned harvest date nor a verified Doc 04 e-PHT issue date was extracted — MPEDA's mandatory 20-day validity window cannot be confirmed.",
        severity: "critical",
      });
    } else {
      findings.push({
        title: "MPEDA e-PHT Issue Date Unverified",
        detail: audit.extracted.ephtSampleDate?.trim()
          ? `Doc 04 records a sample collection date (${formatDateHuman(audit.extracted.ephtSampleDate)}), but lacks a verified certificate issue date — a sample collection date alone cannot establish MPEDA's mandatory 20-day validity window.`
          : "No verified certificate issue date provenance is present on Doc 04 — MPEDA's mandatory 20-day validity window cannot be confirmed (and any sample date alone cannot establish certificate validity).",
        severity: "critical",
      });
    }
  } else if (ephtAge > 20) {
    findings.push({
      title: "Expired Pre-Harvest Certificate (Doc 04 vs Doc 05)",
      detail: `MPEDA e-PHT was issued ${issueText} — ${ephtAge} days before planned harvest (${harvestText}), exceeding MPEDA's mandatory 20-day validity limit by ${ephtAge - 20} days.`,
      severity: "critical",
    });
  } else if (ephtAge < 0) {
    findings.push({
      title: "Certificate Date Chronology Conflict (Doc 04 vs Doc 05)",
      detail: `Planned harvest (${harvestText}) precedes the MPEDA e-PHT issue date (${issueText}). Re-verify sampling and harvest logs.`,
      severity: "critical",
    });
  } else if (legacyEphtUnknown) {
    findings.push({
      title: "Legacy Record — MPEDA e-PHT Provenance Unconfirmed",
      detail: `Stored certificate issue date (${issueText}, ${ephtAge} days before planned harvest ${harvestText}) predates strict provenance flags. Re-run the dossier in AquaGate to verify the Doc 04 date directly.`,
      severity: "warning",
    });
  } else {
    findings.push({
      title: "MPEDA e-PHT Certificate Valid (Doc 04 vs Doc 05)",
      detail: `Issued ${issueText} for planned harvest ${harvestText} (${ephtAge} days — within MPEDA's mandatory 20-day validity window).`,
      severity: "ok",
    });
  }

  const postWithdrawalMatch = `${audit.header ?? ""} ${audit.summary ?? ""}`.match(
    /(?:withdrawal completion|post-|on or after)\s*\(?(\d{4}-\d{2}-\d{2})\)?/i
  );
  const headerAndSummary = `${audit.header ?? ""} ${audit.summary ?? ""}`;
  const hasUnverifiedWdHold =
    audit.verdictStatus === "Blocked" &&
    /unverified doc 03 withdrawal period|confirm doc 03 wd|omits a verified label withdrawal period/i.test(
      headerAndSummary
    );
  const hasPostWithdrawalSampleHold =
    audit.verdictStatus === "Blocked" &&
    !hasUnverifiedWdHold &&
    /post-withdrawal sample|sample predates|lacks a verified sample collection date/i.test(
      headerAndSummary
    );
  const postWdCompleteIso =
    postWithdrawalMatch?.[1] ??
    permittedInputs
      .filter((i) => i.applicationDateVerified === true && Boolean(i.applicationDate?.trim()))
      .map((i) => {
        const wd = i.withdrawalDays && i.withdrawalDays < 999 ? i.withdrawalDays : 14;
        return addDaysIso(i.applicationDate, wd);
      })
      .sort()
      .at(-1) ??
    "";
  const postWdCompleteText = postWdCompleteIso
    ? formatDateHuman(postWdCompleteIso)
    : "withdrawal completion";

  if (hasUnverifiedWdHold) {
    findings.push({
      title: "Verified Doc 03 Withdrawal Period Missing",
      detail:
        "Doc 03 logs antimicrobial usage without an explicitly printed label withdrawal period. Estimated default withdrawal windows cannot clear treated lots — confirm the documented label withdrawal period in Doc 03.",
      severity: "critical",
    });
  } else if (hasPostWithdrawalSampleHold) {
    findings.push({
      title: "Post-Withdrawal Sample Collection Verification Required (Doc 04 vs Doc 03)",
      detail: `Antimicrobial withdrawal completed on ${postWdCompleteText}, but Doc 04 either records a sample date prior to completion or omits a verified Sample Collection Date confirming testing on or after ${postWdCompleteText}.`,
      severity: "critical",
    });
  }

  // 4. Cross-Document Traceability Verification (Docs 01–05)
  let traceabilityFullyVerified = false;
  if (audit.integrityAlert?.detected && audit.integrityAlert.conflicts.length > 0) {
    for (const conflict of audit.integrityAlert.conflicts) {
      findings.push({
        title: `Traceability Mismatch Detected (${conflict.field})`,
        detail: `${conflict.details} [${conflict.conflictingFiles.join(" · ")}]`,
        severity: "critical",
      });
    }
  } else {
    const claims = audit.extracted.documentClaims ?? [];
    const totalDocs = audit.files.length;
    const farmDocs = claims.filter((c) => Boolean(c.farmId?.trim()) && c.farmIdFromText === true).length;
    const pondDocs = claims.filter((c) => Boolean(c.pondNumber?.trim()) && c.pondFromText === true).length;
    const speciesDocs = claims.filter((c) => Boolean(c.species?.trim()) && c.speciesFromText === true).length;
    const lotDocs = claims.filter((c) => Boolean(c.lotId?.trim()) && c.lotFromText === true).length;

    const allCovered =
      totalDocs > 0 &&
      farmDocs >= totalDocs &&
      pondDocs >= totalDocs &&
      speciesDocs >= totalDocs &&
      lotDocs >= totalDocs;
    traceabilityFullyVerified = allCovered;
    findings.push({
      title: allCovered
        ? "Traceability Verified (Docs 01–05)"
        : "Traceability Clean Across Available Document Claims",
      detail: allCovered
        ? `Farm ID (${audit.farmId}), Pond (${audit.extracted.pondNumber}), Species (${audit.extracted.species}), and Lot ID (${audit.lotId}) match across all ${totalDocs} submitted records.`
        : `No conflicts detected among available claims (Farm ID ${audit.farmId} in ${farmDocs}/${totalDocs} records, Pond ${audit.extracted.pondNumber} in ${pondDocs}/${totalDocs}, Species ${audit.extracted.species} in ${speciesDocs}/${totalDocs}, Lot ${audit.lotId} in ${lotDocs}/${totalDocs}).`,
      severity: allCovered ? "ok" : "warning",
    });
  }

  // Determine clear Market Routing Guidance (Where can this lot be exported?)
  const passing = audit.markets.filter((m) => m.status === "Pass");
  const blocked = audit.markets.filter((m) => m.status !== "Pass");

  const agent2BannedFlag = (audit.steps ?? []).some(
    (s) => s.id === "agent-2" && Boolean(s.toolOutput?.caaBannedDetected)
  );
  const hasBannedSubstance =
    capVal > 0 ||
    nitroVal > 0 ||
    mgVal > 0 ||
    enroVal > 0 ||
    ciproVal > 0 ||
    Boolean(capInput || nitroInput || mgInput || enroInput || agent2BannedFlag);

  let destination: QmDestinationGuidance;
  let nextSteps: string[];

  const allCoreResiduesPrinted = isCoreResiduePanelComplete(audit.extracted);
  const unverifiedEphtForHold = !ephtIssueVerified && !legacyEphtUnknown;
  const hasMissingHarvestOnlyWithIssueDate = Boolean(
    !harvestDateVerified && Boolean(audit.extracted.ephtIssueDate?.trim()) && !legacyEphtUnknown
  );
  const needsFreshEphtSampleOrCert = Boolean(
    (!legacyEphtUnknown && ephtIssueVerified && (ephtAge > 20 || ephtAge < 0)) ||
      (legacyEphtUnknown && (ephtAge > 20 || ephtAge < 0)) ||
      (unverifiedEphtForHold && harvestDateVerified) ||
      (!harvestDateVerified && !Boolean(audit.extracted.ephtIssueDate?.trim()) && !legacyEphtUnknown)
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
    !hasTreatmentChronologyConflict &&
    !hasUnverifiedHarvestWithTreatment;

  const needsEphtOrRecordHold =
    hasEphtHold ||
    !harvestDateVerified ||
    hasCrossDocMismatch ||
    hasTreatmentChronologyConflict ||
    hasUnverifiedHarvestWithTreatment ||
    hasUnverifiedWdHold ||
    hasPostWithdrawalSampleHold ||
    hasGenericBlockedHold ||
    (allCoreResiduesPrinted && !audit.safeHarvestTimeline?.required && otcFail.length === 0 && passing.length === 0);

  if (hasBannedSubstance) {
    destination = {
      caseType: "blocked_permanent",
      headline: "NONE — 0 of 4 Markets Eligible (Permanent Export Block)",
      eligibleMarketsLabel: "NONE (USA, EU, Japan, and China are all BLOCKED)",
      blockedMarketsLabel: "USA (FDA), EU (EFSA), Japan (MHLW), China (GACC)",
      explanation: `Prohibited zero-tolerance substance under India's CAA June 2026 Order and all importing authorities. Shipping anywhere risks mandatory US FDA Import Alert (DWPE Red List) / EU RASFF border rejection (~₹${(audit.preventedLossInrCr || 1.14).toFixed(2)} Cr average container loss) and plant-wide export suspension. Waiting extra days cannot clear a zero-tolerance banned antibiotic.`,
    };
    nextSteps = [
      `Hold harvest nets immediately and cancel reefer container dispatch for Lot ${audit.lotId}.`,
      `Quarantine ${audit.extracted.pondNumber} — strictly DO NOT harvest for export or blend with clean ponds.`,
      `Log non-compliance under India CAA / MPEDA traceability rules and audit farm input supplier invoices (especially ${capInput?.name ?? "banned feed/medicine premixes"}).`,
      "Mandate full pond sanitation, verified drug-free inputs, and a fresh clean crop & 20-day MPEDA e-PHT cycle before any future export booking.",
    ];
  } else if (needsEphtOrRecordHold || !allCoreResiduesPrinted) {
    const isPanelOnly = !needsEphtOrRecordHold && !allCoreResiduesPrinted;
    const isCombinedPanelAndEpht = needsEphtOrRecordHold && !allCoreResiduesPrinted;

    destination = {
      caseType: "hold_recertify",
      headline: isPanelOnly
        ? "Incomplete Residue Panel — Verify Unprinted Target Analytes Before Dispatch"
        : isCombinedPanelAndEpht
          ? "On Administrative Hold — Re-Certification & Complete Residue Panel Required"
          : hasMissingHarvestOnlyWithIssueDate
            ? "On Administrative Hold — Planned Harvest Date Missing in Doc 05"
            : hasUnverifiedWdHold
              ? "On Hold — Confirm Documented Withdrawal Period in Doc 03"
              : hasPostWithdrawalSampleHold
                ? `On Hold — Verified Post-Withdrawal Sample (${postWdCompleteText}+) Required`
                : hasTreatmentChronologyConflict
                  ? "On Administrative Hold — Treatment Chronology Conflict Requires Verification"
                  : hasUnverifiedHarvestWithTreatment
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
            ? `No zero-tolerance CAA banned drug was found, and Doc 04 prints an e-PHT issue date (${issueText}), but Doc 05 omits the Planned Harvest Date. Hold dispatch until an attested Doc 05 harvest date is supplied to verify the 20-day validity window.`
            : hasUnverifiedWdHold
              ? "Doc 03 records antimicrobial usage but omits a printed label withdrawal period. Estimated default withdrawal windows cannot authorize export clearance — submit an attested Doc 03 log with the documented withdrawal period before clearing any market."
              : hasPostWithdrawalSampleHold
                ? `Antimicrobial withdrawal completed on ${postWdCompleteText}, but Doc 04 either sampled earlier or omits a verified Sample Collection Date confirming testing on or after ${postWdCompleteText}. A certificate issue date alone cannot verify post-withdrawal sampling — hold dispatch until a passing MPEDA e-PHT with Sample Collection Date >= ${postWdCompleteText} is submitted.`
                : hasTreatmentChronologyConflict
                  ? "Doc 03 logs a treatment date after the planned Doc 05 harvest date, creating a withdrawal chronology conflict. Hold dispatch until treatment dates, harvest schedule, and MPEDA e-PHT records are verified."
                  : hasUnverifiedHarvestWithTreatment
                    ? "Doc 03 records medication usage, but Doc 05 omits an explicit planned harvest date. Hold dispatch until the actual planned harvest date and corresponding withdrawal clearance are verified."
                    : "No zero-tolerance CAA banned drug was found in the lot, but export clearance is blocked until an attested MPEDA e-PHT certificate (with verified issue date ≤20 days before harvest) and reconciled traceability documents are submitted.",
    };
    const holdBookingDate = audit.safeHarvestTimeline?.required
      ? formatDateHuman(audit.safeHarvestTimeline.earliestEphtBookingDate)
      : "";
    const holdCollectDate = audit.safeHarvestTimeline?.required
      ? formatDateHuman(
          audit.safeHarvestTimeline.activeTreatmentWithdrawalHold !== false &&
            audit.safeHarvestTimeline.withdrawalCompleteDate > audit.safeHarvestTimeline.earliestSafeHarvestDate
            ? audit.safeHarvestTimeline.withdrawalCompleteDate
            : audit.safeHarvestTimeline.activeTreatmentWithdrawalHold
              ? audit.safeHarvestTimeline.withdrawalCompleteDate
              : audit.safeHarvestTimeline.earliestSafeHarvestDate
        )
      : "";
    nextSteps = [
      `Hold harvest nets for ${audit.extracted.pondNumber} (${audit.lotId}) until ${!allCoreResiduesPrinted ? "all four core residue analytes and " : ""}all pending verification checks clear.`,
      ...(!harvestDateVerified
        ? [
            "Upload or update Doc 05 (Harvest Batch Slip) with the explicit Planned Harvest Date so the 20-day MPEDA e-PHT window and any withdrawal timelines can be verified.",
          ]
        : []),
      ...(hasTreatmentChronologyConflict
        ? [
            "Reconcile Doc 03 treatment application dates against the Doc 05 Planned Harvest Date before calculating withdrawal clearance.",
          ]
        : []),
      ...(hasUnverifiedWdHold
        ? [
            "Confirm and update Doc 03 (Farm Input & Medicine Log) with the printed label withdrawal period for every antimicrobial treatment before clearing export.",
          ]
        : []),
      ...(needsFreshEphtSampleOrCert ||
      hasPostWithdrawalSampleHold ||
      hasGenericBlockedHold ||
      (!allCoreResiduesPrinted && Boolean(audit.safeHarvestTimeline?.required))
        ? audit.safeHarvestTimeline?.required && !hasTreatmentChronologyConflict && harvestDateVerified
          ? [
              `Complete ${audit.safeHarvestTimeline.drugName} withdrawal/clearance first; reserve MPEDA e-PHT booking from ${holdBookingDate} and collect pond-side sample ONLY on or after ${holdCollectDate}${needsFreshEphtSampleOrCert ? " (ensuring replacement certificate issue date is within 20 days prior to planned harvest)" : ""}.`,
            ]
          : hasPostWithdrawalSampleHold && needsFreshEphtSampleOrCert
            ? [
                `Submit a passing MPEDA e-PHT report meeting BOTH requirements: a verified Sample Collection Date on or after ${postWdCompleteText} AND a certificate issue date within 20 days prior to planned harvest.`,
              ]
            : hasPostWithdrawalSampleHold
              ? [
                  `Submit a passing MPEDA e-PHT report with a verified Sample Collection Date on or after ${postWdCompleteText} (a certificate issue date alone without collection-date proof cannot clear a post-withdrawal hold).`,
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
            ...(otcFail.length > 0 || sulfVal > 100
              ? [
                  `Retain destination holds on exceedances (${otcVal > 100 ? `Oxytetracycline ${otcVal.toFixed(1)} µg/kg` : `Sulfonamides ${sulfVal.toFixed(1)} µg/kg`} exceeding ${otcFail.map((m) => m.label).join(", ") || "target MRLs"}) until a passing post-clearance laboratory retest confirms compliance.`,
                ]
              : []),
          ]
        : []),
      "Re-upload the updated dossier into AquaGate before releasing the lot for packing or container booking.",
    ];
  } else if (
    passing.length === 4 &&
    audit.verdictStatus === "Export Ready" &&
    !audit.safeHarvestTimeline?.required
  ) {
    const weightClause =
      audit.extracted.tonnageVerified === true
        ? ` for ${formatTonnageMt(audit.extracted.tonnageMt, true)}`
        : "";
    destination = {
      caseType: "cleared_all",
      headline: legacyEphtUnknown
        ? "Saved Verdict: Export Ready (Legacy Record — Verify e-PHT Date Before Dispatch)"
        : "Eligible for All 4 Target Markets (USA, European Union, Japan & China)",
      eligibleMarketsLabel: legacyEphtUnknown
        ? "Saved as Passed: USA (FDA), EU (EFSA), Japan (MHLW), China (GACC) — verify e-PHT provenance"
        : "USA (FDA), EU (EFSA), Japan (MHLW), China (GACC)",
      blockedMarketsLabel: legacyEphtUnknown
        ? "None recorded in legacy snapshot (re-check e-PHT date provenance)"
        : "None (4 of 4 markets cleared)",
      explanation: legacyEphtUnknown
        ? `This saved legacy record lists all 4 markets as passed under its historical verdict, but it lacks strict Doc 04 e-PHT issue-date provenance flags (and/or verified harvest mass). Confirm the printed Doc 04 certificate issue date (<=20 days prior to harvest) before relying on this saved verdict to authorize dispatch.`
        : traceabilityFullyVerified
          ? `All statutory MRLs, India CAA 75-drug zero-tolerance rules, cross-document traceability checks, and the 20-day MPEDA e-PHT validity window passed cleanly. Safe to authorize pond harvest nets and reefer dispatch${weightClause}.`
          : `All statutory MRLs, India CAA 75-drug zero-tolerance rules, and the 20-day MPEDA e-PHT validity window passed, and no conflicts were found among the available traceability claims (full cross-document pond/lot/species text coverage is incomplete — review traceability summary before dispatch)${weightClause}.`,
    };
    nextSteps = legacyEphtUnknown
      ? [
          `Confirm the original Doc 04 MPEDA e-PHT certificate confirms an issue date ≤20 days prior to ${harvestText} before authorizing harvest for ${audit.extracted.pondNumber} (${audit.lotId}).`,
          "Re-run this legacy dossier once in AquaGate to attach verified Doc 04 e-PHT date and weight provenance.",
          "Maintain sealed traceability labels from pond harvest crates through IQF / block-freezing packing lines once verified.",
        ]
      : [
          `Authorize harvest net deployment at ${audit.extracted.pondNumber} (${audit.lotId}) on ${harvestText}.`,
          `Attach this AquaGate Compliance Certificate (with SHA-256 integrity seal; obtain Quality Lead sign-off if required by buyer EIC pack) and MPEDA e-PHT (${audit.extracted.ephtCertId ?? "verified"}).`,
          "Maintain sealed traceability labels from pond harvest crates through IQF / block-freezing packing lines.",
        ];
  } else {
    const holdsAllMarketsForWithdrawal = Boolean(
      audit.safeHarvestTimeline?.required &&
        (audit.safeHarvestTimeline.activeTreatmentWithdrawalHold === true ||
          (audit.safeHarvestTimeline.activeTreatmentWithdrawalHold === undefined &&
            (hasVerifiedDocWithdrawal || hasInferredTimelineEstimate)) ||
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
    destination = {
      caseType: "partial_split",
      headline: `Withdrawal Hold Required — Hold All Markets Until ${safeDate}`,
      eligibleMarketsLabel: hasVerifiedDocWithdrawal
        ? "NONE on planned date (mandatory antibiotic withdrawal incomplete)"
        : "NONE on planned date (pending confirmed withdrawal / clearance)",
      blockedMarketsLabel: `Held until ${safeDate}: ${heldList}`,
      explanation: hasVerifiedDocWithdrawal
        ? `Doc 03 confirms the ${audit.safeHarvestTimeline.withdrawalDays}-day ${audit.safeHarvestTimeline.drugName} withdrawal period does not complete until ${formatDateHuman(audit.safeHarvestTimeline.withdrawalCompleteDate)}. Shipment to all markets must hold ${delayDays} days until ${safeDate} and pass a post-withdrawal laboratory retest + fresh MPEDA e-PHT before export.`
        : hasInferredTimelineEstimate
          ? !appDateVerified && wdVerified
            ? `Doc 03 references ${audit.safeHarvestTimeline.drugName} with a printed ${audit.safeHarvestTimeline.withdrawalDays}-day withdrawal period, but the application date could not be extracted. Using a conservative estimated baseline, hold all markets ~${delayDays} days until ${safeDate} (or confirm the exact dosing date) and pass a post-withdrawal laboratory retest before dispatch.`
            : `Doc 03 references ${audit.safeHarvestTimeline.drugName} without complete date or withdrawal-period fields. Using conservative estimated defaults (${audit.safeHarvestTimeline.withdrawalDays}-day withdrawal), hold all markets ~${delayDays} days until ${safeDate} (or confirm exact Doc 03 dosing dates) and pass a post-withdrawal laboratory retest before dispatch.`
          : `Estimated residue clearance hold requires waiting ${delayDays} days until ${safeDate} followed by a passing post-withdrawal laboratory retest and fresh MPEDA e-PHT before harvest dispatch.`,
    };
    nextSteps = [
      `Hold pond harvest for ${audit.extracted.pondNumber} (${audit.lotId}) across all markets until ${hasInferredTimelineEstimate ? `Doc 03 dosing logs are verified (est. ${safeDate})` : `${safeDate} (${delayDays} days delay)`}.`,
      ...(hasVerifiedDocWithdrawal
        ? [
            `Complete the mandatory ${audit.safeHarvestTimeline.withdrawalDays}-day ${audit.safeHarvestTimeline.drugName} withdrawal ending ${formatDateHuman(audit.safeHarvestTimeline.withdrawalCompleteDate)}.`,
          ]
        : hasInferredTimelineEstimate
          ? [
              !appDateVerified && wdVerified
                ? `Verify the exact application date for ${audit.safeHarvestTimeline.drugName} in Doc 03 farm records (applying Doc 03's printed ${audit.safeHarvestTimeline.withdrawalDays}d withdrawal period).`
                : `Verify the exact ${!appDateVerified ? "application date and " : ""}label withdrawal period for ${audit.safeHarvestTimeline.drugName} in Doc 03 farm records (estimated default: ${audit.safeHarvestTimeline.withdrawalDays}d).`,
            ]
          : []),
      `Reserve verification MPEDA e-PHT booking from ${bookingText}, with pond-side sample collection on or after withdrawal completion (${collectText}) before netting.`,
      "Authorize packing and export dispatch ONLY after passing post-withdrawal laboratory MRL retest and clean e-PHT clearance.",
    ];
  } else {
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

    destination = {
      caseType: "partial_split",
      headline:
        passing.length > 0
          ? legacyEphtUnknown
            ? `Saved Split-Market Record (${harvestText} · Verify e-PHT Date): ${passNames.join(" & ")} · Hold ${blockNames.join(" & ")}`
            : `Split-Market Eligibility (Planned ${harvestText}): ${passNames.join(" & ")} Clear · Hold ${blockNames.join(" & ")}`
          : `Temporary Withdrawal Hold — No Markets Eligible Until ${safeDate}`,
      eligibleMarketsLabel:
        passing.length > 0
          ? legacyEphtUnknown
            ? `Saved as Passed (verify e-PHT provenance): ${passWithLimits}`
            : `${passWithLimits} (scoped to ${harvestText})`
          : passWithLimits,
      blockedMarketsLabel: blockWithLimits,
      explanation:
        legacyEphtUnknown && passing.length > 0
          ? `Saved historical snapshot lists ${passNames.join(" and ")} as passing for ${harvestText}, while ${blockNames.join(" and ")} remain blocked — however this legacy record lacks strict Doc 04 e-PHT issue-date provenance. Confirm the printed Doc 04 certificate issue date (<=20 days prior to harvest) and obtain a passing retest for held buyers before dispatch.`
          : audit.safeHarvestTimeline?.required
            ? passing.length > 0
              ? hasInferredTimelineEstimate
                ? !appDateVerified && wdVerified
                  ? `For audited harvest date ${harvestText}, shipment clears ONLY ${passNames.join(" and ")} buyers (re-validate if planned harvest changes). ${blockNames.join(" and ")} orders must remain held until the Doc 03 dosing date is confirmed, harvest is delayed ~${delayDays} days until ${safeDate} (${audit.safeHarvestTimeline.withdrawalDays}d Doc 03 withdrawal from estimated baseline), AND a passing post-withdrawal lab retest + fresh MPEDA e-PHT verify residues below statutory MRL limits.`
                  : `For audited harvest date ${harvestText}, shipment clears ONLY ${passNames.join(" and ")} buyers (re-validate if planned harvest changes). ${blockNames.join(" and ")} orders must remain held until Doc 03 dosing logs are confirmed, harvest is delayed ~${delayDays} days until ${safeDate} (est. ${audit.safeHarvestTimeline.withdrawalDays}d default withdrawal), AND a passing post-withdrawal lab retest + fresh MPEDA e-PHT verify residues below statutory MRL limits.`
                : `For audited harvest date ${harvestText}, shipment clears ONLY ${passNames.join(" and ")} buyers (re-validate if planned harvest changes). ${blockNames.join(" and ")} orders must remain held: delay pond harvest by ${delayDays} days until ${safeDate} and keep ${blockNames.join(" / ")} shipments blocked until a passing post-withdrawal laboratory retest and fresh MPEDA e-PHT confirm residues below statutory MRL limits.`
              : `Permitted antibiotic residue currently exceeds thresholds for all 4 markets (${blockNames.join(", ")}). Delay pond harvest by ${delayDays} days until ${safeDate}, then pass a fresh MPEDA e-PHT laboratory retest confirming residues are below statutory MRL limits before any dispatch.`
            : `For audited harvest date ${harvestText}, this lot satisfies ${passNames.join(" & ")} regulatory thresholds (re-validate if harvest date shifts), while ${blockNames.join(" & ")} remain blocked under stricter MRL / certificate rules until verified by passing lab re-testing.`,
    };
    nextSteps = [
      passing.length > 0
        ? legacyEphtUnknown
          ? `Confirm the printed Doc 04 MPEDA e-PHT certificate issue date (<=20 days prior to planned harvest ${harvestText}) before relying on this saved verdict to dispatch Lot ${audit.lotId} to ${passNames.join(", ")}, or re-run the dossier in AquaGate.`
          : `Commercial decision (for planned harvest ${harvestText}): Route Lot ${audit.lotId} strictly to passing buyers (${passNames.join(", ")}) on that schedule, hold/re-validate if the harvest date changes, OR hold all harvest.`
        : `Hold harvest nets for ${audit.extracted.pondNumber} (${audit.lotId}) until a passing lab retest verifies permitted residues below MRL limits.`,
      ...(audit.safeHarvestTimeline?.required
        ? [
            matchedTimelineInput && appDateVerified && wdVerified
              ? `Delay pond harvest (for ${blockNames.join(", ")} buyers) by ${delayDays} days until ${safeDate} (nominal ${audit.safeHarvestTimeline.withdrawalDays}d withdrawal ended ${formatDateHuman(audit.safeHarvestTimeline.withdrawalCompleteDate)}).`
              : hasInferredTimelineEstimate
                ? !appDateVerified && wdVerified
                  ? `Confirm exact ${audit.safeHarvestTimeline.drugName} treatment application date in Doc 03, and hold blocked ${blockNames.join(", ")} orders until ${safeDate} (${audit.safeHarvestTimeline.withdrawalDays}d Doc 03 WD from est. baseline) and passing MRL retest.`
                  : `Confirm exact ${audit.safeHarvestTimeline.drugName} ${!appDateVerified ? "treatment dates and " : ""}withdrawal period in Doc 03, and hold blocked ${blockNames.join(", ")} orders until ${safeDate} (est. ${audit.safeHarvestTimeline.withdrawalDays}d default WD) and passing MRL retest.`
                : `Hold blocked ${blockNames.join(", ")} buyer orders ~${delayDays} days until ${safeDate} based on Doc 04 residue levels (no matching Doc 03 ${audit.safeHarvestTimeline.drugName} log extracted) and await clean laboratory MRL clearance.`,
            `Reserve verification MPEDA e-PHT booking from ${formatDateHuman(audit.safeHarvestTimeline.earliestEphtBookingDate)}, collect post-hold samples on or after ${safeDate}, and release held ${blockNames.join(", ")} orders ONLY after passing laboratory MRL retest results.`,
          ]
        : [
            `Segregate export cartons and health certificates exclusively for approved destinations (${passNames.join(", ")}).`,
          ]),
      "Strictly isolate blocked buyer orders from split-eligible lots at cold-storage packing.",
    ];
    }
  }

  return {
    findings,
    destination,
    nextSteps,
  };
}
