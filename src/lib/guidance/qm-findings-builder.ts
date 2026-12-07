import { CAA_BANNED_ANALYTE_KEYS, CAA_BANNED_NAME_RX } from "@/lib/compliance/caa-ban-registry";
import { addDaysIso, diffCalendarDays } from "@/lib/extraction/deterministic-parser";
import {
  formatDateHuman,
  getLabAnalyteValue,
  hasVerifiedEphtIssueDate,
  isLegacyEphtProvenanceUnknown,
  type QmFindingItem,
} from "@/lib/guidance/qm-formatters";
import type { AuditRunResult, ExtractedInputUsage } from "@/types/audit";

export interface QmBriefContext {
  findings: QmFindingItem[];
  capVal: number;
  nitroVal: number;
  mgVal: number;
  otcVal: number;
  enroVal: number;
  ciproVal: number;
  sulfVal: number;
  capInput?: ExtractedInputUsage;
  nitroInput?: ExtractedInputUsage;
  mgInput?: ExtractedInputUsage;
  enroInput?: ExtractedInputUsage;
  otherBannedLab?: { name: string; measuredUgKg: number };
  otherBannedInput?: ExtractedInputUsage;
  matchedTimelineInput?: ExtractedInputUsage;
  permittedInputs: ExtractedInputUsage[];
  harvestDateVerified: boolean;
  appDateVerified: boolean;
  wdVerified: boolean;
  hasVerifiedDocWithdrawal: boolean;
  hasInferredTimelineEstimate: boolean;
  hasTreatmentChronologyConflict: boolean;
  hasUnverifiedHarvestWithTreatment: boolean;
  ephtAge: number;
  ephtIssueVerified: boolean;
  legacyEphtUnknown: boolean;
  issueText: string;
  harvestText: string;
  hasUnverifiedWdHold: boolean;
  hasPostWithdrawalSampleHold: boolean;
  postWdCompleteText: string;
  traceabilityFullyVerified: boolean;
  otcFail: ReadonlyArray<{ label: string; limit: number }>;
}

/** Builds structured plain-English findings and shared analytical state for QM destination routing. */
export function buildQmFindingsContext(audit: AuditRunResult): QmBriefContext {
  const findings: QmFindingItem[] = [];
  const findInput = (rx: RegExp) => audit.extracted.inputsUsed.find((entry) => rx.test(entry.name));

  const capVal = getLabAnalyteValue(audit, "chloramphenicol");
  const nitroVal = getLabAnalyteValue(audit, "nitrofurans");
  const mgVal = getLabAnalyteValue(audit, "malachite_green");
  const otcVal = getLabAnalyteValue(audit, "oxytetracycline");
  const enroVal = getLabAnalyteValue(audit, "enrofloxacin");
  const ciproVal = getLabAnalyteValue(audit, "ciprofloxacin");
  const sulfVal = getLabAnalyteValue(audit, "sulfonamides");

  const capInput = findInput(/chloramphenicol|chloram-?vet|thiamphenicol/i);
  const nitroInput = findInput(/nitrofuran|furazolidone|furaltadone|nifursol|dnsh|aoz|amoz|ahd|sem/i);
  const mgInput = findInput(/malachite|crystal\s+violet|gentian\s+violet|brilliant\s+green/i);
  const enroInput = findInput(
    /enrofloxacin|ciprofloxacin|sarafloxacin|norfloxacin|ofloxacin|oxolinic|flumequine/i
  );

  const coreHandledKeys = new Set([
    "chloramphenicol",
    "nitrofurans",
    "aoz",
    "amoz",
    "ahd",
    "sem",
    "malachite_green",
    "oxytetracycline",
    "enrofloxacin",
    "ciprofloxacin",
    "sulfonamides",
  ]);
  const otherBannedLab = audit.extracted.labAnalytesUgKg.find(
    (a) => CAA_BANNED_ANALYTE_KEYS.has(a.key) && !coreHandledKeys.has(a.key) && a.measuredUgKg > 0
  );
  const otherBannedInput = audit.extracted.inputsUsed.find(
    (inp) =>
      CAA_BANNED_NAME_RX.test(inp.name) &&
      !/chloramphenicol|chloram-?vet|nitrofuran|furazolidone|furaltadone|malachite|enrofloxacin|ciprofloxacin/i.test(
        inp.name
      )
  );

  if (capVal > 0 || capInput) {
    const srcParts = [
      ...(capVal > 0 ? ["Doc 04 Lab Report"] : []),
      ...(capInput ? ["Doc 03 Input Log"] : []),
    ];
    const labPhrase =
      capVal > 0
        ? `Chloramphenicol measured at ${capVal.toFixed(2)} µg/kg`
        : "Chloramphenicol-containing product logged in farm medicine register";
    const inputPhrase = capInput
      ? `${capVal > 0 ? ", corroborated by " : " "}unregistered input entry logged ${capInput.applicationDateVerified === true && capInput.applicationDate ? `on ${formatDateHuman(capInput.applicationDate)}` : "(application date unverified)"} (${capInput.name})`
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
    const srcParts = [
      ...(nitroVal > 0 ? ["Doc 04 Lab Report"] : []),
      ...(nitroInput ? ["Doc 03 Input Log"] : []),
    ];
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

  if (otherBannedLab || otherBannedInput) {
    findings.push({
      title: `Prohibited CAA Class Detected (${otherBannedLab?.name ?? otherBannedInput?.name})`,
      detail: `${otherBannedLab ? `${otherBannedLab.name} measured at ${otherBannedLab.measuredUgKg.toFixed(2)} µg/kg` : `Prohibited CAA substance (${otherBannedInput?.name}) logged in Doc 03`}. Strictly prohibited under India CAA June 2026 Order (S.O. 1158(E) & S.O. 4338(E)).`,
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
    ? (audit.extracted.inputsUsed.find(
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
      ))
    : undefined;
  const permittedInputs = audit.extracted.inputsUsed.filter((inp) => !CAA_BANNED_NAME_RX.test(inp.name));
  const appDateVerified = Boolean(
    matchedTimelineInput &&
    (audit.safeHarvestTimeline?.drugAppliedDateVerified ?? matchedTimelineInput.applicationDateVerified) ===
      true &&
    Boolean(matchedTimelineInput.applicationDate?.trim())
  );
  const wdVerified = Boolean(
    matchedTimelineInput &&
    (audit.safeHarvestTimeline?.withdrawalDaysVerified ?? matchedTimelineInput.withdrawalDaysVerified) !==
      false &&
    Boolean(matchedTimelineInput.withdrawalDays && matchedTimelineInput.withdrawalDays < 999)
  );
  const documentedWdDays =
    matchedTimelineInput?.withdrawalDays && matchedTimelineInput.withdrawalDays < 999
      ? matchedTimelineInput.withdrawalDays
      : (audit.safeHarvestTimeline?.withdrawalDays ?? 0);
  const documentedElapsedDays =
    harvestDateVerified && appDateVerified && matchedTimelineInput?.applicationDate
      ? diffCalendarDays(audit.extracted.harvestDate, matchedTimelineInput.applicationDate)
      : 0;

  const chronologyConflictInputs = harvestDateVerified
    ? audit.extracted.inputsUsed.filter(
        (inp) =>
          inp.applicationDateVerified !== false &&
          Boolean(inp.applicationDate?.trim()) &&
          diffCalendarDays(audit.extracted.harvestDate, inp.applicationDate) < 0
      )
    : [];
  const integrityHasTreatmentConflict = (audit.integrityAlert?.conflicts ?? []).some((c) =>
    c.field.toLowerCase().includes("treatment chronology")
  );
  const hasTreatmentChronologyConflict = chronologyConflictInputs.length > 0 || integrityHasTreatmentConflict;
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
      const daysAfter = Math.abs(diffCalendarDays(audit.extracted.harvestDate, conflictInp.applicationDate));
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

  const headerAndSummary = `${audit.header ?? ""} ${audit.summary ?? ""}`;
  const postWithdrawalMatch = headerAndSummary.match(
    /(?:withdrawal completion|post-|on or after)\s*\(?(\d{4}-\d{2}-\d{2})\)?/i
  );
  const hasUnverifiedWdHold =
    audit.verdictStatus === "Blocked" &&
    /unverified doc 03 withdrawal period|confirm doc 03 wd|omits a verified label withdrawal period/i.test(
      headerAndSummary
    );
  const hasPostWithdrawalSampleHold =
    audit.verdictStatus === "Blocked" &&
    !hasUnverifiedWdHold &&
    /post-withdrawal sample|sample predates|lacks a verified sample collection date/i.test(headerAndSummary);
  const postWdCompleteIso =
    postWithdrawalMatch?.[1] ??
    permittedInputs
      .filter((i) => i.applicationDateVerified === true && Boolean(i.applicationDate?.trim()))
      .map((i) =>
        addDaysIso(i.applicationDate, i.withdrawalDays && i.withdrawalDays < 999 ? i.withdrawalDays : 14)
      )
      .sort()
      .at(-1) ??
    "";
  const postWdCompleteText = postWdCompleteIso ? formatDateHuman(postWdCompleteIso) : "withdrawal completion";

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

  return {
    findings,
    capVal,
    nitroVal,
    mgVal,
    otcVal,
    enroVal,
    ciproVal,
    sulfVal,
    capInput,
    nitroInput,
    mgInput,
    enroInput,
    otherBannedLab,
    otherBannedInput,
    matchedTimelineInput,
    permittedInputs,
    harvestDateVerified,
    appDateVerified,
    wdVerified,
    hasVerifiedDocWithdrawal,
    hasInferredTimelineEstimate,
    hasTreatmentChronologyConflict,
    hasUnverifiedHarvestWithTreatment,
    ephtAge,
    ephtIssueVerified,
    legacyEphtUnknown,
    issueText,
    harvestText,
    hasUnverifiedWdHold,
    hasPostWithdrawalSampleHold,
    postWdCompleteText,
    traceabilityFullyVerified,
    otcFail,
  };
}
