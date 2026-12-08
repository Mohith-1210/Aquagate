import { CAA_BANNED_ANALYTE_KEYS, CAA_BANNED_NAME_RX } from "@/lib/compliance/caa-ban-registry";
import {
  formatDateHuman,
  getLabAnalyteValue,
  hasVerifiedEphtIssueDate,
  type QmFindingItem,
} from "@/lib/guidance/qm-formatters";
import {
  appendEphtAndTraceabilityFindings,
  appendWithdrawalFindings,
  evaluateEphtAndPostWdState,
  evaluateWithdrawalState,
} from "@/lib/guidance/qm-withdrawal-findings";
import type { AuditRunResult, ExtractedInputUsage } from "@/types/audit";

/** Precomputed Quality Manager findings and extracted flag context shared across destination builders. */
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

const CORE_HANDLED_KEYS = new Set([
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

const OTC_MARKETS = [
  { label: "USA", limit: 2000 },
  { label: "Japan", limit: 200 },
  { label: "EU", limit: 100 },
  { label: "China", limit: 100 },
] as const;

const CORE_PANEL_REQUIREMENTS = [
  { keys: ["chloramphenicol"], label: "Chloramphenicol" },
  { keys: ["nitrofurans", "aoz", "amoz", "ahd", "sem"], label: "Nitrofurans" },
  { keys: ["malachite_green"], label: "Malachite Green" },
  { keys: ["oxytetracycline"], label: "Oxytetracycline" },
];

function formatSourceParts(labVal: number, input?: ExtractedInputUsage): string {
  const parts = [...(labVal > 0 ? ["Doc 04 Lab Report"] : []), ...(input ? ["Doc 03 Input Log"] : [])];
  return parts.join(" & ");
}

function formatInputDateSuffix(inp: ExtractedInputUsage): string {
  return inp.applicationDateVerified === true && inp.applicationDate
    ? `on ${formatDateHuman(inp.applicationDate)}`
    : "(application date unverified)";
}

function buildCapFinding(capVal: number, capInput?: ExtractedInputUsage): QmFindingItem | null {
  if (capVal <= 0 && !capInput) return null;
  const labPhrase =
    capVal > 0
      ? `Chloramphenicol measured at ${capVal.toFixed(2)} µg/kg`
      : "Chloramphenicol-containing product logged in farm medicine register";
  const inputPhrase = capInput
    ? `${capVal > 0 ? ", corroborated by " : " "}unregistered input entry logged ${formatInputDateSuffix(capInput)} (${capInput.name})`
    : "";
  const euClause =
    capVal > 0.15
      ? " and exceeds EU RPA (0.15 µg/kg) as well as USA, Japan, and China zero-tolerance limits"
      : capVal > 0
        ? " (within EU RPA 0.15 µg/kg, but fails India CAA zero tolerance and USA, Japan, and China 0.00 ND limits)"
        : " in violation of India CAA Prohibition Order (June 3, 2026 — zero tolerance)";
  return {
    title: `Banned Antibiotic Detected (${formatSourceParts(capVal, capInput)})`,
    detail: `${labPhrase}${inputPhrase}. Violates India CAA Prohibition Order (June 3, 2026 — zero tolerance)${euClause}.`,
    severity: "critical",
  };
}

function buildNitroFinding(nitroVal: number, nitroInput?: ExtractedInputUsage): QmFindingItem | null {
  if (nitroVal <= 0 && !nitroInput) return null;
  const detailLead =
    nitroVal > 0
      ? `Nitrofurans (AOZ/AMOZ/AHD/SEM) measured at ${nitroVal.toFixed(2)} µg/kg`
      : `Banned nitrofuran input (${nitroInput?.name}) logged ${nitroInput ? formatInputDateSuffix(nitroInput) : ""}`;
  return {
    title: `Banned Nitrofuran Metabolites Detected (${formatSourceParts(nitroVal, nitroInput)})`,
    detail: `${detailLead}. Prohibited by India CAA June 2026 Order and fails USA/Japan/China zero tolerance${nitroVal > 0.5 ? " and EU RPA (0.50 µg/kg)" : ""}.`,
    severity: "critical",
  };
}

function buildMgFinding(mgVal: number, mgInput?: ExtractedInputUsage): QmFindingItem | null {
  if (mgVal <= 0 && !mgInput) return null;
  const detailLead =
    mgVal > 0
      ? `Malachite Green / LMG measured at ${mgVal.toFixed(2)} µg/kg`
      : `Prohibited dye (${mgInput?.name}) recorded ${mgInput ? formatInputDateSuffix(mgInput) : ""}`;
  return {
    title: "Banned Triphenylmethane Dye Detected (Malachite Green / LMG)",
    detail: `${detailLead}. Strictly banned in aquaculture under India CAA and major export authorities.`,
    severity: "critical",
  };
}

function appendQuinoloneOtherAndSulfFindings(params: {
  enroVal: number;
  ciproVal: number;
  sulfVal: number;
  enroInput: ExtractedInputUsage | undefined;
  otherBannedLab: { name: string; measuredUgKg: number } | undefined;
  otherBannedInput: ExtractedInputUsage | undefined;
  findings: QmFindingItem[];
}): void {
  const { enroVal, ciproVal, sulfVal, enroInput, otherBannedLab, otherBannedInput, findings } = params;
  const qVal = Math.max(enroVal, ciproVal);
  if (qVal > 0 || enroInput) {
    const lead =
      qVal > 0
        ? `Fluoroquinolone residue measured at ${qVal.toFixed(2)} µg/kg`
        : `Prohibited fluoroquinolone (${enroInput?.name}) logged`;
    findings.push({
      title: "Prohibited Fluoroquinolone Detected (Enrofloxacin / Ciprofloxacin)",
      detail: `${lead}. Violates India CAA ban and international export import alerts.`,
      severity: "critical",
    });
  }
  if (otherBannedLab || otherBannedInput) {
    const label = otherBannedLab?.name ?? otherBannedInput?.name;
    const detailLead = otherBannedLab
      ? `${otherBannedLab.name} measured at ${otherBannedLab.measuredUgKg.toFixed(2)} µg/kg`
      : `Prohibited CAA substance (${otherBannedInput?.name}) logged in Doc 03`;
    findings.push({
      title: `Prohibited CAA Class Detected (${label})`,
      detail: `${detailLead}. Strictly prohibited under India CAA June 2026 Order (S.O. 1158(E) & S.O. 4338(E)).`,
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
}

function appendBannedAndSulfFindings(audit: AuditRunResult, findings: QmFindingItem[]) {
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

  const otherBannedLab = audit.extracted.labAnalytesUgKg.find(
    (a) => CAA_BANNED_ANALYTE_KEYS.has(a.key) && !CORE_HANDLED_KEYS.has(a.key) && a.measuredUgKg > 0
  );
  const otherBannedInput = audit.extracted.inputsUsed.find(
    (inp) =>
      CAA_BANNED_NAME_RX.test(inp.name) &&
      !/chloramphenicol|chloram-?vet|nitrofuran|furazolidone|furaltadone|malachite|enrofloxacin|ciprofloxacin/i.test(
        inp.name
      )
  );

  for (const item of [
    buildCapFinding(capVal, capInput),
    buildNitroFinding(nitroVal, nitroInput),
    buildMgFinding(mgVal, mgInput),
  ]) {
    if (item) findings.push(item);
  }
  appendQuinoloneOtherAndSulfFindings({
    enroVal,
    ciproVal,
    sulfVal,
    enroInput,
    otherBannedLab,
    otherBannedInput,
    findings,
  });

  return {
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
  };
}

function appendEmptyPanelFinding(audit: AuditRunResult, findings: QmFindingItem[]): void {
  const legacyUnconfirmed = audit.extracted.ephtIssueDateVerified === undefined;
  const printedNd = legacyUnconfirmed
    ? []
    : CORE_PANEL_REQUIREMENTS.filter((req) =>
        audit.extracted.labAnalytesUgKg.some(
          (a) => req.keys.includes(a.key) && a.explicitlyPrinted === true && a.measuredUgKg === 0
        )
      ).map((req) => req.label);
  const missingCore = legacyUnconfirmed
    ? CORE_PANEL_REQUIREMENTS.map((req) => req.label)
    : CORE_PANEL_REQUIREMENTS.filter(
        (req) =>
          !audit.extracted.labAnalytesUgKg.some(
            (a) => req.keys.includes(a.key) && (a.explicitlyPrinted === true || a.measuredUgKg > 0)
          )
      ).map((req) => req.label);

  if (legacyUnconfirmed) {
    findings.push({
      title: "Legacy Residue Screen — Strict Printed-State Provenance Unconfirmed",
      detail:
        "Saved 0.00 µg/kg analyte entries on this legacy audit predate strict Doc 04 printed-state verification flags; re-run the dossier in AquaGate to confirm all target residues directly from the lab report.",
      severity: "warning",
    });
  } else if (printedNd.length > 0) {
    findings.push({
      title:
        missingCore.length > 0
          ? "Partial Residue Screen — Incomplete Panel (Doc 04 Lab Report)"
          : "Clean Antibiotic Residue Screen (Doc 04 Lab Report)",
      detail: `Tested Non-Detected (0.00 µg/kg) on Doc 04: ${printedNd.join(", ")}.${missingCore.length > 0 ? ` Missing core target analytes not verified from extracted lab rows: ${missingCore.join(", ")}.` : ""}`,
      severity: missingCore.length > 0 ? "warning" : "ok",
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

function buildOtcExceedanceFinding(params: {
  audit: AuditRunResult;
  otcVal: number;
  harvestDateVerified: boolean;
  otcPass: ReadonlyArray<(typeof OTC_MARKETS)[number]>;
  otcFail: ReadonlyArray<(typeof OTC_MARKETS)[number]>;
}): QmFindingItem {
  const { audit, otcVal, harvestDateVerified, otcPass, otcFail } = params;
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
  return {
    title: `Oxytetracycline Exceeds ${otcFail.map((m) => m.label).join(" / ")} MRL (Doc 04 Lab Report)`,
    detail: `Oxytetracycline measured at ${otcVal.toFixed(1)} µg/kg${reportedOnClause}${harvestRefClause}. ${passPhrase} ${failPhrase}.`,
    severity: otcPass.length === 0 ? "critical" : "warning",
  };
}

function appendOtcAndPanelFindings(
  audit: AuditRunResult,
  otcVal: number,
  harvestDateVerified: boolean,
  findings: QmFindingItem[]
) {
  const otcPass = OTC_MARKETS.filter((m) => otcVal <= m.limit);
  const otcFail = OTC_MARKETS.filter((m) => otcVal > m.limit);

  if (otcVal > 0 && otcFail.length > 0) {
    findings.push(buildOtcExceedanceFinding({ audit, otcVal, harvestDateVerified, otcPass, otcFail }));
    return otcFail;
  }
  if (otcVal > 0) {
    findings.push({
      title: "Permitted Residue Within All Market Limits (Doc 04 Lab Report)",
      detail: `Oxytetracycline measured at ${otcVal.toFixed(1)} µg/kg — at or below USA (2000 µg/kg), EU (100 µg/kg), Japan (200 µg/kg), and China (100 µg/kg) thresholds.`,
      severity: "ok",
    });
    return otcFail;
  }
  if (findings.length === 0) {
    appendEmptyPanelFinding(audit, findings);
  }
  return otcFail;
}

/** Builds structured plain-English findings and shared analytical state for QM destination routing. */
export function buildQmFindingsContext(audit: AuditRunResult): QmBriefContext {
  const findings: QmFindingItem[] = [];
  const residues = appendBannedAndSulfFindings(audit, findings);
  const harvestDateVerified =
    audit.extracted.harvestDateVerified !== false && Boolean(audit.extracted.harvestDate?.trim());
  const otcFail = appendOtcAndPanelFindings(audit, residues.otcVal, harvestDateVerified, findings);
  const ws = evaluateWithdrawalState(audit, harvestDateVerified);
  appendWithdrawalFindings(audit, ws, findings);
  const epht = evaluateEphtAndPostWdState(audit, ws.permittedInputs);
  const traceabilityFullyVerified = appendEphtAndTraceabilityFindings(
    audit,
    epht,
    harvestDateVerified,
    findings
  );

  return {
    findings,
    ...residues,
    matchedTimelineInput: ws.matchedTimelineInput,
    permittedInputs: ws.permittedInputs,
    harvestDateVerified,
    appDateVerified: ws.appDateVerified,
    wdVerified: ws.wdVerified,
    hasVerifiedDocWithdrawal: ws.hasVerifiedDocWithdrawal,
    hasInferredTimelineEstimate: ws.hasInferredTimelineEstimate,
    hasTreatmentChronologyConflict: ws.hasTreatmentChronologyConflict,
    hasUnverifiedHarvestWithTreatment: ws.hasUnverifiedHarvestWithTreatment,
    ...epht,
    traceabilityFullyVerified,
    otcFail,
  };
}
