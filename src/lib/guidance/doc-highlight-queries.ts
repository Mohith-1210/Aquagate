import rules from "@/data/regulatory-rules.json";
import { CAA_BANNED_NAME_RX } from "@/lib/compliance/caa-ban-registry";
import type { CandidateQuery } from "@/lib/extraction/pdf-text-locator";
import type { AuditRunResult, ExtractedAnalyte, ExtractedInputUsage, MandatoryDocKey } from "@/types/audit";

/** Shared inspection duration constant (11.0s pacing across 5 uploaded records) safe for hook/page import without pulling pdfjs. */
export const LIVE_INSPECTION_TOTAL_MS = 11000;

/** Input descriptor pairing a mandatory pre-harvest slot with an uploaded `File`. */
export interface InspectionDocInput {
  slotKey: MandatoryDocKey;
  slotIndex: string;
  slotTitle: string;
  file: File;
}

const NITRO_KEYS = new Set(["aoz", "amoz", "ahd", "sem", "dnsh", "nitrofurans", "nitrofuran"]);

function pickHighestAnalyte(
  analytes: ExtractedAnalyte[],
  keys: string[]
): { entry: ExtractedAnalyte | undefined; value: number; explicitlyVerified: boolean } {
  const matches = analytes.filter((a) => keys.includes(a.key));
  if (matches.length === 0) return { entry: undefined, value: 0, explicitlyVerified: false };
  const sorted = [...matches].sort((a, b) => b.measuredUgKg - a.measuredUgKg);
  const top = sorted[0];
  if (!top) return { entry: undefined, value: 0, explicitlyVerified: false };
  return {
    entry: top,
    value: top.measuredUgKg,
    explicitlyVerified: matches.some((m) => m.explicitlyPrinted === true || m.measuredUgKg > 0),
  };
}

export function getAnalyteReadings(auditResult: AuditRunResult | null) {
  const ext = auditResult?.extracted;
  const analytes = ext?.labAnalytesUgKg ?? [];
  const cap = pickHighestAnalyte(analytes, ["chloramphenicol"]);
  const nitro = pickHighestAnalyte(analytes, Array.from(NITRO_KEYS));
  const coreMg = pickHighestAnalyte(analytes, ["malachite_green"]);
  const mg = pickHighestAnalyte(analytes, ["malachite_green", "crystal_violet"]);
  const enro = pickHighestAnalyte(analytes, [
    "enrofloxacin",
    "ciprofloxacin",
    "sarafloxacin",
    "norfloxacin",
    "ofloxacin",
    "oxolinic_acid",
    "flumequine",
  ]);
  const otc = pickHighestAnalyte(analytes, ["oxytetracycline"]);

  const datesVerified = Boolean(
    ext &&
    ext.ephtIssueDateVerified !== false &&
    ext.harvestDateVerified !== false &&
    Boolean(ext.ephtIssueDate?.trim()) &&
    ext.ePhtAgeDays >= 0
  );
  const expiredEpht = Boolean(
    ext && datesVerified && ext.ePhtAgeDays > rules.mpedaShaphari.ePhtMaxValidityDays
  );
  const unverifiedEpht = Boolean(ext && !datesVerified);
  const corePanelVerified = Boolean(
    ext &&
    ext.labDataExtracted !== false &&
    cap.explicitlyVerified &&
    nitro.explicitlyVerified &&
    coreMg.explicitlyVerified &&
    otc.explicitlyVerified
  );

  return {
    ext,
    cap: cap.value,
    nitro: nitro.value,
    nitroLabel: nitro.entry?.name || nitro.entry?.key?.toUpperCase() || "Nitrofurans",
    nitroToken: nitro.entry?.key?.toUpperCase() || "AOZ",
    mg: mg.value,
    enro: enro.value,
    enroName: enro.entry?.name || enro.entry?.key || "Enrofloxacin",
    enroKey: enro.entry?.key || "enrofloxacin",
    otc: otc.value,
    datesVerified,
    expiredEpht,
    unverifiedEpht,
    corePanelVerified,
  };
}

export function formatMarketOutcomesLine(auditResult: AuditRunResult | null): string {
  if (!auditResult?.markets?.length) {
    return "Comparing against USA 0.00 | EU RPA | Japan ND | China ND...";
  }
  const tag = (code: "USA" | "EU" | "Japan" | "China") => {
    const m = auditResult.markets.find((mk) => mk.code === code);
    if (!m) return "N/A";
    if (m.thresholdBar?.unavailable) return "HOLD";
    return m.status.toUpperCase();
  };
  return `vs USA (${tag("USA")}) | EU (${tag("EU")}) | Japan (${tag("Japan")}) | China (${tag("China")})`;
}

export function classifyInputsUsed(inputsUsed: ExtractedInputUsage[] | undefined) {
  const list = inputsUsed ?? [];
  const banned = list.filter((inp) => CAA_BANNED_NAME_RX.test(inp.name));
  const withdrawalHeld = list.filter(
    (inp) =>
      !CAA_BANNED_NAME_RX.test(inp.name) && typeof inp.withdrawalDays === "number" && inp.withdrawalDays > 0
  );
  return { list, banned, withdrawalHeld, primaryFlagged: banned[0] ?? withdrawalHeld[0] ?? list[0] };
}

/** Builds ordered context-aware search queries from real extracted entities and audit outcomes. */
export function buildCandidateQueriesForDoc(
  slotKey: MandatoryDocKey,
  auditResult: AuditRunResult | null
): CandidateQuery[] {
  const r = getAnalyteReadings(auditResult);
  const { ext } = r;
  if (!ext) return [];

  const claim = ext.documentClaims?.find((c) => c.docType === slotKey);
  const mismatch = auditResult?.integrityAlert?.detected;

  if (slotKey === "caa_farm_id") {
    const farmId = claim?.farmId || ext.farmId;
    const pond = claim?.pondNumber || ext.pondNumber;
    const baseTag = `Extracted: CAA Farm ID ${farmId} · Pond ${pond}`;
    const tone = mismatch ? "crimson" : "sage";
    const list: CandidateQuery[] = [];
    if (farmId && farmId !== "UNSPECIFIED-FARM-ID") {
      list.push({ term: farmId, tagLabel: baseTag, tone });
      const shortFarm = farmId.replace(/^CAA[-_]?/i, "");
      if (shortFarm.length >= 4 && shortFarm !== farmId)
        list.push({ term: shortFarm, tagLabel: baseTag, tone });
    }
    if (pond) list.push({ term: pond, tagLabel: `Extracted: Pond ${pond} · ${ext.species}`, tone });
    list.push({ term: ext.species, tagLabel: `Verified Species: ${ext.species}`, tone });
    list.push({ term: "Registration", tagLabel: baseTag, tone });
    return list;
  }

  if (slotKey === "hatchery_cert") {
    const tone = mismatch ? "ochre" : "sage";
    const baseTag = `Extracted: ${ext.hatchery} · Stocked ${ext.stockingDate}`;
    const list: CandidateQuery[] = [];
    if (ext.hatchery && !ext.hatchery.startsWith("CAA / SHAPHARI")) {
      list.push({ term: ext.hatchery, tagLabel: baseTag, tone });
      const tokens = ext.hatchery
        .split(/[\s,._-]+/)
        .filter((t) => t.length >= 5 && !/^(hatchery|shrimp|aqua|private|limited|pvt|ltd)$/i.test(t));
      if (tokens[0]) list.push({ term: tokens[0], tagLabel: baseTag, tone });
    }
    if (ext.stockingDate)
      list.push({ term: ext.stockingDate, tagLabel: `Stocked Date: ${ext.stockingDate}`, tone });
    list.push({ term: "PL-", tagLabel: baseTag, tone });
    list.push({ term: "SPF", tagLabel: baseTag, tone });
    list.push({ term: "Hatchery", tagLabel: baseTag, tone });
    return list;
  }

  if (slotKey === "input_log") {
    const { banned, withdrawalHeld, primaryFlagged } = classifyInputsUsed(ext.inputsUsed);
    const hasBan = banned.length > 0;
    const hasAnyAntimicrobial = hasBan || withdrawalHeld.length > 0 || (ext.inputsUsed?.length ?? 0) > 0;
    const list: CandidateQuery[] = [];

    for (const entry of [...banned, ...withdrawalHeld]) {
      const entryBanned = CAA_BANNED_NAME_RX.test(entry.name);
      const tone: CandidateQuery["tone"] = entryBanned ? "crimson" : "ochre";
      const wdText =
        entry.withdrawalDays && entry.withdrawalDays < 999
          ? `${entry.withdrawalDays}d withdrawal check`
          : "CAA prohibited input check";
      const dateDisplay = entry.applicationDateVerified === false ? "Date unverified" : entry.applicationDate;
      const tag = `Extracted: ${entry.name} (${dateDisplay}) · ${wdText}`;
      list.push({ term: entry.name, tagLabel: tag, tone });
      if (entry.applicationDateVerified !== false && entry.applicationDate)
        list.push({ term: entry.applicationDate, tagLabel: tag, tone });
    }

    if (!hasAnyAntimicrobial) {
      const cleanTag = "Verified: Feed & probiotics only (0 prohibited drugs logged)";
      for (const entry of ext.inputsAndDates ?? []) {
        const token = entry.split(/[\s,(]+/).find((w) => w.length >= 5);
        if (token) list.push({ term: token, tagLabel: cleanTag, tone: "sage" });
      }
      list.push({ term: "Probiotic", tagLabel: cleanTag, tone: "sage" });
      list.push({ term: "Feed", tagLabel: cleanTag, tone: "sage" });
    } else {
      const flagLabel = primaryFlagged
        ? `Flagged Input: ${primaryFlagged.name}`
        : "Antimicrobial Input Check";
      list.push({ term: "Input", tagLabel: flagLabel, tone: hasBan ? "crimson" : "ochre" });
    }
    return list;
  }

  if (slotKey === "mpeda_epht") {
    const marketLine = formatMarketOutcomesLine(auditResult);
    const list: CandidateQuery[] = [];
    const excludeLimitRx = /(?:EU\s*RPA|\bRPA\b|\bMRL\b|\bLimit\b|threshold|\bLOD\b|\bLOQ\b|<\s*0\.)/i;
    if (r.cap > 0) {
      const tag = `Extracted: Chloramphenicol = ${r.cap.toFixed(2)} µg/kg · ${marketLine}`;
      list.push({
        term: r.cap.toFixed(2),
        tagLabel: tag,
        tone: "crimson",
        contextRx: /chloramphenicol|\bcap\b/i,
        excludeLineRx: excludeLimitRx,
      });
      list.push({ term: "Chloramphenicol", tagLabel: tag, tone: "crimson" });
    }
    if (r.nitro > 0) {
      const tag = `Extracted: ${r.nitroLabel} = ${r.nitro.toFixed(2)} µg/kg · ${marketLine}`;
      list.push({
        term: r.nitro.toFixed(2),
        tagLabel: tag,
        tone: "crimson",
        contextRx: /(aoz|amoz|ahd|sem|dnsh|nitrofuran)/i,
        excludeLineRx: excludeLimitRx,
      });
      list.push({ term: r.nitroToken, tagLabel: tag, tone: "crimson" });
      list.push({ term: "Nitrofuran", tagLabel: tag, tone: "crimson" });
    }
    if (r.mg > 0) {
      const tag = `Extracted: Malachite Green = ${r.mg.toFixed(2)} µg/kg · ${marketLine}`;
      list.push({
        term: r.mg.toFixed(2),
        tagLabel: tag,
        tone: "crimson",
        contextRx: /malachite|crystal\s*violet|\blmg\b/i,
        excludeLineRx: excludeLimitRx,
      });
      list.push({ term: "Malachite", tagLabel: tag, tone: "crimson" });
    }
    if (r.enro > 0) {
      const fqLabel = r.enroName;
      const fqContextRx =
        new Map<string, RegExp>([
          ["sarafloxacin", /sarafloxacin|fluoroquinolone/i],
          ["norfloxacin", /norfloxacin|fluoroquinolone/i],
          ["ofloxacin", /ofloxacin|fluoroquinolone/i],
          ["oxolinic_acid", /oxolinic|fluoroquinolone/i],
          ["flumequine", /flumequine|fluoroquinolone/i],
          ["ciprofloxacin", /ciprofloxacin|enrofloxacin/i],
        ]).get(r.enroKey) ?? /enrofloxacin|fluoroquinolone/i;
      const tag = `Extracted: ${fqLabel} = ${r.enro.toFixed(2)} µg/kg · ${marketLine}`;
      list.push({
        term: r.enro.toFixed(2),
        tagLabel: tag,
        tone: "crimson",
        contextRx: fqContextRx,
        excludeLineRx: excludeLimitRx,
      });
      list.push({ term: fqLabel.split(" ")[0] ?? fqLabel, tagLabel: tag, tone: "crimson" });
    }
    if (r.otc > 100) {
      const tone: CandidateQuery["tone"] = r.otc > 2000 ? "crimson" : "ochre";
      const tag = `Extracted: Oxytetracycline = ${r.otc.toFixed(1)} µg/kg · ${marketLine}`;
      list.push({
        term: r.otc.toFixed(1),
        tagLabel: tag,
        tone,
        contextRx: /oxytetracycline|\botc\b/i,
        excludeLineRx: excludeLimitRx,
      });
      list.push({ term: "Oxytetracycline", tagLabel: tag, tone });
    }
    if (r.expiredEpht && ext.ephtIssueDate) {
      list.push({
        term: ext.ephtIssueDate,
        tagLabel: `Extracted Issue Date: ${ext.ephtIssueDate} (${ext.ePhtAgeDays}d > ${rules.mpedaShaphari.ePhtMaxValidityDays}d MPEDA cap) → EXPIRED`,
        tone: "crimson",
      });
    }

    const hasAnyAnalyteIssue = r.cap > 0 || r.nitro > 0 || r.mg > 0 || r.enro > 0 || r.otc > 100;
    if (!r.corePanelVerified) {
      const incompleteTag = "Incomplete or unreadable Doc 04 lab panel — manual review required";
      list.push({ term: "LC-MS", tagLabel: incompleteTag, tone: "crimson" });
      list.push({ term: "Chloramphenicol", tagLabel: incompleteTag, tone: "crimson" });
    } else if (!r.expiredEpht && !r.unverifiedEpht && !hasAnyAnalyteIssue) {
      const cleanTag = `Verified: Core CAA screen ND · e-PHT ${ext.ephtIssueDate} (${ext.ePhtAgeDays}d ≤ ${rules.mpedaShaphari.ePhtMaxValidityDays}d cap)`;
      if (ext.ephtIssueDate) list.push({ term: ext.ephtIssueDate, tagLabel: cleanTag, tone: "sage" });
      list.push({ term: "Chloramphenicol", tagLabel: cleanTag, tone: "sage" });
      list.push({ term: "Not Detected", tagLabel: cleanTag, tone: "sage" });
      list.push({ term: "LC-MS", tagLabel: cleanTag, tone: "sage" });
    } else if (r.expiredEpht) {
      list.push({
        term: "LC-MS",
        tagLabel: `Scanned e-PHT table · Report age ${ext.ePhtAgeDays}d exceeds ${rules.mpedaShaphari.ePhtMaxValidityDays}d limit`,
        tone: "crimson",
      });
    } else {
      list.push({ term: "LC-MS", tagLabel: `Scanned LC-MS table · ${marketLine}`, tone: "terracotta" });
    }
    return list;
  }

  const harvestTag = mismatch
    ? `Extracted ${claim?.pondNumber ?? claim?.farmId ?? ext.lotId} → CROSS_DOC_MISMATCH (${auditResult?.integrityAlert?.conflicts[0]?.field ?? "Conflict"})`
    : r.unverifiedEpht
      ? `Lot ${ext.lotId} · Harvest/e-PHT date window UNVERIFIED`
      : `Extracted: Lot ${ext.lotId} · Harvest Date ${ext.harvestDate} (${ext.tonnageMt} MT)`;
  const harvestTone: CandidateQuery["tone"] = mismatch || r.unverifiedEpht ? "crimson" : "sage";

  const list: CandidateQuery[] = [];
  if (mismatch && claim?.pondNumber)
    list.push({ term: claim.pondNumber, tagLabel: harvestTag, tone: "crimson" });
  if (mismatch && claim?.farmId) list.push({ term: claim.farmId, tagLabel: harvestTag, tone: "crimson" });
  if (ext.harvestDate) list.push({ term: ext.harvestDate, tagLabel: harvestTag, tone: harvestTone });
  if (ext.lotId && ext.lotId !== "LOT-UNSPECIFIED")
    list.push({ term: ext.lotId, tagLabel: harvestTag, tone: harvestTone });
  list.push({ term: "Harvest Date", tagLabel: harvestTag, tone: harvestTone });
  list.push({ term: "Harvest", tagLabel: harvestTag, tone: harvestTone });
  return list;
}
