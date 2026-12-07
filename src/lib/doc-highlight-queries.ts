import rules from "@/data/regulatory-rules.json";
import type { CandidateQuery } from "@/lib/pdf-text-locator";
import type { AuditRunResult, ExtractedAnalyte, ExtractedInputUsage, MandatoryDocKey } from "@/types/audit";

/** Input descriptor pairing a mandatory pre-harvest slot with an uploaded `File`. */
export interface InspectionDocInput {
  slotKey: MandatoryDocKey;
  slotIndex: string;
  slotTitle: string;
  file: File;
}

/** Structured per-document reasoning entry shown in the live inspection side-feed. */
export interface DocReasoningRow {
  docIdx: number;
  header: string;
  extracted: string;
  comparison: string;
  statusTone: "sage" | "ochre" | "crimson";
}

const NITRO_KEYS = new Set(["aoz", "amoz", "ahd", "sem", "dnsh", "nitrofurans", "nitrofuran"]);
const BANNED_INPUT_NAME_RX =
  /chloramphenicol|chloram-?vet|nitrofuran|furazolidone|furaltadone|nitrofurantoin|nitrofurazone|malachite|crystal\s*violet|enrofloxacin|ciprofloxacin|colistin|metronidazole|dimetridazole|ronidazole/i;

function pickHighestAnalyte(
  analytes: ExtractedAnalyte[],
  keys: string[]
): { entry: ExtractedAnalyte | undefined; value: number; explicitlyVerified: boolean } {
  const matches = analytes.filter((a) => keys.includes(a.key));
  if (matches.length === 0) return { entry: undefined, value: 0, explicitlyVerified: false };
  const sorted = [...matches].sort((a, b) => b.measuredUgKg - a.measuredUgKg);
  const top = sorted[0];
  return {
    entry: top,
    value: top.measuredUgKg,
    explicitlyVerified: matches.some((m) => m.explicitlyPrinted === true || m.measuredUgKg > 0),
  };
}

function getAnalyteReadings(auditResult: AuditRunResult | null) {
  const ext = auditResult?.extracted;
  const analytes = ext?.labAnalytesUgKg ?? [];
  const cap = pickHighestAnalyte(analytes, ["chloramphenicol"]);
  const nitro = pickHighestAnalyte(analytes, Array.from(NITRO_KEYS));
  const mg = pickHighestAnalyte(analytes, ["malachite_green", "crystal_violet"]);
  const enro = pickHighestAnalyte(analytes, ["enrofloxacin", "ciprofloxacin"]);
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
      mg.explicitlyVerified &&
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
    otc: otc.value,
    datesVerified,
    expiredEpht,
    unverifiedEpht,
    corePanelVerified,
  };
}

function formatMarketOutcomesLine(auditResult: AuditRunResult | null): string {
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

function classifyInputsUsed(inputsUsed: ExtractedInputUsage[] | undefined) {
  const list = inputsUsed ?? [];
  const banned = list.filter((inp) => BANNED_INPUT_NAME_RX.test(inp.name));
  const withdrawalHeld = list.filter(
    (inp) => !BANNED_INPUT_NAME_RX.test(inp.name) && typeof inp.withdrawalDays === "number" && inp.withdrawalDays > 0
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
      if (shortFarm.length >= 4 && shortFarm !== farmId) list.push({ term: shortFarm, tagLabel: baseTag, tone });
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
    if (ext.stockingDate) list.push({ term: ext.stockingDate, tagLabel: `Stocked Date: ${ext.stockingDate}`, tone });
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
      const entryBanned = BANNED_INPUT_NAME_RX.test(entry.name);
      const tone: CandidateQuery["tone"] = entryBanned ? "crimson" : "ochre";
      const wdText =
        entry.withdrawalDays && entry.withdrawalDays < 999
          ? `${entry.withdrawalDays}d withdrawal check`
          : "CAA prohibited input check";
      const dateDisplay = entry.applicationDateVerified === false ? "Date unverified" : entry.applicationDate;
      const tag = `Extracted: ${entry.name} (${dateDisplay}) · ${wdText}`;
      list.push({ term: entry.name, tagLabel: tag, tone });
      if (entry.applicationDateVerified !== false && entry.applicationDate) {
        list.push({ term: entry.applicationDate, tagLabel: tag, tone });
      }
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
      const flagLabel = primaryFlagged ? `Flagged Input: ${primaryFlagged.name}` : "Antimicrobial Input Check";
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
      list.push({ term: r.cap.toFixed(2), tagLabel: tag, tone: "crimson", contextRx: /chloramphenicol|\bcap\b/i, excludeLineRx: excludeLimitRx });
      list.push({ term: "Chloramphenicol", tagLabel: tag, tone: "crimson" });
    }
    if (r.nitro > 0) {
      const tag = `Extracted: ${r.nitroLabel} = ${r.nitro.toFixed(2)} µg/kg · ${marketLine}`;
      list.push({ term: r.nitro.toFixed(2), tagLabel: tag, tone: "crimson", contextRx: /(aoz|amoz|ahd|sem|dnsh|nitrofuran)/i, excludeLineRx: excludeLimitRx });
      list.push({ term: r.nitroToken, tagLabel: tag, tone: "crimson" });
      list.push({ term: "Nitrofuran", tagLabel: tag, tone: "crimson" });
    }
    if (r.mg > 0) {
      const tag = `Extracted: Malachite Green = ${r.mg.toFixed(2)} µg/kg · ${marketLine}`;
      list.push({ term: r.mg.toFixed(2), tagLabel: tag, tone: "crimson", contextRx: /malachite|crystal\s*violet|\blmg\b/i, excludeLineRx: excludeLimitRx });
      list.push({ term: "Malachite", tagLabel: tag, tone: "crimson" });
    }
    if (r.enro > 0) {
      const tag = `Extracted: Fluoroquinolone = ${r.enro.toFixed(2)} µg/kg · ${marketLine}`;
      list.push({ term: r.enro.toFixed(2), tagLabel: tag, tone: "crimson", contextRx: /enrofloxacin|ciprofloxacin/i, excludeLineRx: excludeLimitRx });
      list.push({ term: "Enrofloxacin", tagLabel: tag, tone: "crimson" });
    }
    if (r.otc > 100) {
      const tone: CandidateQuery["tone"] = r.otc > 2000 ? "crimson" : "ochre";
      const tag = `Extracted: Oxytetracycline = ${r.otc.toFixed(1)} µg/kg · ${marketLine}`;
      list.push({ term: r.otc.toFixed(1), tagLabel: tag, tone, contextRx: /oxytetracycline|\botc\b/i, excludeLineRx: excludeLimitRx });
      list.push({ term: "Oxytetracycline", tagLabel: tag, tone });
    }
    if (r.expiredEpht && ext.ephtIssueDate) {
      const tag = `Extracted Issue Date: ${ext.ephtIssueDate} (${ext.ePhtAgeDays}d > ${rules.mpedaShaphari.ePhtMaxValidityDays}d MPEDA cap) → EXPIRED`;
      list.push({ term: ext.ephtIssueDate, tagLabel: tag, tone: "crimson" });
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
      const expTag = `Scanned e-PHT table · Report age ${ext.ePhtAgeDays}d exceeds ${rules.mpedaShaphari.ePhtMaxValidityDays}d limit`;
      list.push({ term: "LC-MS", tagLabel: expTag, tone: "crimson" });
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
  if (mismatch && claim?.pondNumber) list.push({ term: claim.pondNumber, tagLabel: harvestTag, tone: "crimson" });
  if (mismatch && claim?.farmId) list.push({ term: claim.farmId, tagLabel: harvestTag, tone: "crimson" });
  if (ext.harvestDate) list.push({ term: ext.harvestDate, tagLabel: harvestTag, tone: harvestTone });
  if (ext.lotId && ext.lotId !== "LOT-UNSPECIFIED") list.push({ term: ext.lotId, tagLabel: harvestTag, tone: harvestTone });
  list.push({ term: "Harvest Date", tagLabel: harvestTag, tone: harvestTone });
  list.push({ term: "Harvest", tagLabel: harvestTag, tone: harvestTone });
  return list;
}

/** Synthesizes the five document-by-document reasoning rows shown in the right theater column. */
export function buildDocReasoningRows(
  docs: InspectionDocInput[],
  auditResult: AuditRunResult | null
): DocReasoningRow[] {
  const r = getAnalyteReadings(auditResult);
  const { ext } = r;
  const d0 = docs[0]?.file.name ?? "01_CAA_Farm_ID.pdf";
  const d1 = docs[1]?.file.name ?? "02_Hatchery_Seed.pdf";
  const d2 = docs[2]?.file.name ?? "03_Input_Medicine_Log.pdf";
  const d3 = docs[3]?.file.name ?? "04_MPEDA_ePHT_Report.pdf";
  const d4 = docs[4]?.file.name ?? "05_Harvest_Batch_Slip.pdf";

  const marketSummary = formatMarketOutcomesLine(auditResult);
  let doc4Extracted = "Parsing LC-MS/MS µg/kg analyte table & e-PHT issue date...";
  let doc4Rule = marketSummary;
  let doc4Tone: "sage" | "ochre" | "crimson" = "sage";

  if (ext && auditResult) {
    if (r.cap > 0) {
      doc4Extracted = `Extracted: Chloramphenicol = ${r.cap.toFixed(2)} µg/kg (e-PHT ${ext.ephtIssueDate})`;
      doc4Rule = marketSummary;
      doc4Tone = "crimson";
    } else if (r.nitro > 0) {
      doc4Extracted = `Extracted: ${r.nitroLabel} = ${r.nitro.toFixed(2)} µg/kg (e-PHT ${ext.ephtIssueDate})`;
      doc4Rule = marketSummary;
      doc4Tone = "crimson";
    } else if (r.mg > 0) {
      doc4Extracted = `Extracted: Malachite Green = ${r.mg.toFixed(2)} µg/kg`;
      doc4Rule = marketSummary;
      doc4Tone = "crimson";
    } else if (r.enro > 0) {
      doc4Extracted = `Extracted: Fluoroquinolone = ${r.enro.toFixed(2)} µg/kg`;
      doc4Rule = "vs India CAA 75-Antimicrobial Ban (0.00 Zero Tolerance → FAIL)";
      doc4Tone = "crimson";
    } else if (r.otc > 100) {
      doc4Extracted = `Extracted: Oxytetracycline = ${r.otc.toFixed(1)} µg/kg`;
      doc4Rule = marketSummary;
      doc4Tone = r.otc > 2000 ? "crimson" : "ochre";
    } else if (!r.corePanelVerified) {
      doc4Extracted = "Incomplete / unreadable Doc 04 analyte panel (missing explicit readings)";
      doc4Rule = "Zero-Fabrication Gate: cannot certify ND without full readable e-PHT rows";
      doc4Tone = "crimson";
    } else if (r.unverifiedEpht) {
      doc4Extracted = `Extracted: Core Panel ND · Issue Date unverified`;
      doc4Rule = `vs MPEDA ${rules.mpedaShaphari.ePhtMaxValidityDays}-Day Window → UNVERIFIED DATE`;
      doc4Tone = "crimson";
    } else if (r.expiredEpht) {
      doc4Extracted = `Extracted: Core Panel ND · Issue Date ${ext.ephtIssueDate}`;
      doc4Rule = `vs MPEDA ${rules.mpedaShaphari.ePhtMaxValidityDays}-Day Validity Cap (${ext.ePhtAgeDays}d > ${rules.mpedaShaphari.ePhtMaxValidityDays}d → EXPIRED)`;
      doc4Tone = "crimson";
    } else {
      doc4Extracted = `Extracted: Core Bans = ND · OTC = ${r.otc.toFixed(1)} µg/kg · ${ext.ephtIssueDate}`;
      doc4Rule = marketSummary;
      doc4Tone = "sage";
    }
  }

  const { banned, withdrawalHeld, primaryFlagged } = classifyInputsUsed(ext?.inputsUsed);
  const hasBannedInput = banned.length > 0;
  const conflict = auditResult?.integrityAlert?.conflicts?.[0];
  const hasFarmPondConflict = Boolean(conflict && /farm|pond|lot|species/i.test(conflict.field));

  return [
    {
      docIdx: 0,
      header: `DOC 01 · ${d0}`,
      extracted: ext
        ? `Extracted: CAA Farm ID = ${ext.farmId} · Pond ${ext.pondNumber} (${ext.species})`
        : "Locating CAA Farm Registration ID & Pond coordinates...",
      comparison: !auditResult
        ? "Validating cross-document Farm, Pond, and Species claims..."
        : hasFarmPondConflict
          ? `vs Cross-Document Consistency (${conflict?.field ?? "Conflict"} → MISMATCH)`
          : "vs Cross-Document Farm/Pond/Species Consistency → VERIFIED",
      statusTone: hasFarmPondConflict ? "crimson" : "sage",
    },
    {
      docIdx: 1,
      header: `DOC 02 · ${d1}`,
      extracted: ext
        ? `Extracted: ${ext.hatchery} · Stocked ${ext.stockingDate}`
        : "Locating seed source & stocking date...",
      comparison: !auditResult
        ? "Checking cross-document Seed Source & Farm/Pond consistency..."
        : hasFarmPondConflict
          ? `vs Cross-Document Consistency (${conflict?.field ?? "Conflict"} → MISMATCH)`
          : "vs Cross-Document Seed & Farm/Pond Traceability → VERIFIED",
      statusTone: hasFarmPondConflict ? "crimson" : "sage",
    },
    {
      docIdx: 2,
      header: `DOC 03 · ${d2}`,
      extracted: !ext
        ? "Scanning pond feed, probiotic & antimicrobial administration ledger..."
        : primaryFlagged
          ? `Extracted: ${primaryFlagged.name} (${
              primaryFlagged.applicationDateVerified === false
                ? "Date unverified"
                : primaryFlagged.applicationDate
            }${
              primaryFlagged.withdrawalDays && primaryFlagged.withdrawalDays < 999
                ? `, ${primaryFlagged.withdrawalDays}d WD`
                : ""
            })${banned.length > 1 ? ` + ${banned.length - 1} more banned` : ""}`
          : "Extracted: Feed & probiotics only (0 antimicrobial treatments logged)",
      comparison: !auditResult
        ? "Checking CAA 75 prohibited drugs & withdrawal periods..."
        : hasBannedInput
          ? "vs CAA 75-Antimicrobial Ban (June 3, 2026) → BANNED INPUT LOGGED"
          : auditResult.safeHarvestTimeline?.required
            ? `vs ${auditResult.safeHarvestTimeline.withdrawalDays}d Withdrawal Period (${auditResult.safeHarvestTimeline.daysShort}d short → DELAY HARVEST)`
            : withdrawalHeld.length > 0
              ? "vs Withdrawal Period Schedule → VERIFIED CLEARANCE"
              : "vs CAA Prohibited Inputs & Withdrawal Schedule → VERIFIED",
      statusTone: hasBannedInput ? "crimson" : auditResult?.safeHarvestTimeline?.required ? "ochre" : "sage",
    },
    {
      docIdx: 3,
      header: `DOC 04 · ${d3}`,
      extracted: doc4Extracted,
      comparison: doc4Rule,
      statusTone: doc4Tone,
    },
    {
      docIdx: 4,
      header: `DOC 05 · ${d4}`,
      extracted: ext
        ? `Extracted: Lot ${ext.lotId} · Harvest Date ${ext.harvestDate} · ${ext.tonnageMt} MT`
        : "Locating harvest lot code, biomass & planned harvest date...",
      comparison: !auditResult
        ? "Validating lot integrity & final MPEDA e-PHT age (harvest - issue)..."
        : auditResult.integrityAlert?.detected
          ? `vs Cross-Document Traceability (${auditResult.integrityAlert.conflicts[0]?.field} → FAIL)`
          : r.unverifiedEpht
            ? `vs MPEDA ${rules.mpedaShaphari.ePhtMaxValidityDays}-Day Window → UNVERIFIED DATE`
            : r.expiredEpht
              ? `vs MPEDA ${rules.mpedaShaphari.ePhtMaxValidityDays}-Day Window (${ext!.ePhtAgeDays}d elapsed → EXPIRED)`
              : `vs Lot Traceability & e-PHT ${ext!.ePhtAgeDays}d ≤ ${rules.mpedaShaphari.ePhtMaxValidityDays}d Window → VERIFIED`,
      statusTone: auditResult?.integrityAlert?.detected || r.unverifiedEpht || r.expiredEpht ? "crimson" : "sage",
    },
  ];
}
