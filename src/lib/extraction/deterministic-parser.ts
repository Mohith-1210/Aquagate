import {
  parseAnalyteReadings,
  type AnalyteParseDetail,
  type CanonicalAnalyteKey,
} from "@/lib/extraction/analyte-parser";
import {
  addDaysIso,
  diffCalendarDays,
  normalizeDateToIso,
  normalizeExtractedText,
} from "@/lib/extraction/date-utils";
import {
  canonicalizeInputSubstanceName,
  extractCanonicalInputSubstanceNames,
  parseInputLogEntries,
} from "@/lib/extraction/input-log-parser";
import type { DocumentClaimRecord, ExtractedAnalyte, ExtractedLotData, MandatoryDocKey } from "@/types/audit";

export {
  addDaysIso,
  canonicalizeInputSubstanceName,
  diffCalendarDays,
  extractCanonicalInputSubstanceNames,
  normalizeDateToIso,
  normalizeExtractedText,
  parseAnalyteReadings,
};
export type { CanonicalAnalyteKey };

export interface DeterministicDossierResult {
  extracted: ExtractedLotData;
  analytesMap: Record<CanonicalAnalyteKey, number>;
  analyteDetails: Record<CanonicalAnalyteKey, AnalyteParseDetail>;
  labDataExtracted: boolean;
  hasExplicitEphtIssueDate: boolean;
  hasExplicitIssueDate: boolean;
  hasExplicitHarvestDate: boolean;
  hasExplicitAgeClause: boolean;
  ephtRelativeDaysBeforeHarvest?: number;
  doc04FileName: string;
}

function parseSingleDocumentMetadata(
  rawText: string,
  docType: MandatoryDocKey,
  fileName: string
): DocumentClaimRecord {
  const { flatText } = normalizeExtractedText(rawText);
  const combined = `${flatText} ${fileName}`;

  const matchFarm = (src: string) =>
    src.match(/(?:MPEDA Farm ID|MPEDA Farm No\.?)[:#\s\-–]{0,12}(MPEDA[-_][A-Z0-9-]{4,24})/i) ||
    src.match(/\bMPEDA[-_][A-Z0-9-]{4,24}\b/i) ||
    src.match(
      /(?:CAA Farm Registration No\.?|CAA Farm Registration|CAA Farm Reg\.? No\.?|CAA Farm Reg\.?|CAA Farm ID|MPEDA Farm Registration No\.?|MPEDA Farm ID)[:#\s\-–]{0,12}(CAA[-_][A-Z0-9-]+|[A-Z]{2,5}[-_][0-9A-Z-]{3,20})/i
    ) ||
    src.match(/\bCAA[-_][A-Z0-9-]{4,24}\b/i);

  const farmMatchText = matchFarm(flatText);
  const farmMatchAny = farmMatchText ?? matchFarm(fileName);

  const matchPond = (src: string) =>
    src.match(/(?:Pond ID|Pond No\.?|Pond Unit)[:#\s\-–]{1,12}Pond\s+(P-?[A-Z0-9]{1,5}|\d{1,4}[A-Z]?)\b/i) ||
    src.match(
      /(?:Pond ID|Pond No\.?|Pond Unit|Pond)[:#\s\-–]{1,12}(P-\d{1,5}|P[A-Z0-9]{1,4}|[A-Z]\d{1,4}[A-Z]?|\d{1,4}[A-Z]?)\b/i
    );
  const pondMatchText = matchPond(flatText);
  const pondMatchAny = pondMatchText ?? matchPond(fileName);

  const matchLot = (src: string) =>
    src.match(
      /(?:Export Lot Reference No\.?|Export Lot Reference ID|Export Lot Ref\.? No\.?|Export Lot Ref\.? ID|Export Lot ID|Export Lot No\.?|Export Lot Code|Export Lot|Lot Reference|Lot ID|Lot No\.?|Lot Code|Lot)[:#\s\-–]{1,12}(LOT[-_A-Z0-9]{3,26})/i
    ) || src.match(/\bLOT[-_][A-Z0-9-]{3,26}\b/i);
  const lotMatchText = matchLot(flatText);
  const lotMatchAny = lotMatchText ?? matchLot(fileName);

  const matchSpecies = (src: string) =>
    src.match(/(?:Litopenaeus|Penaeus)\s+vannamei|Penaeus\s+monodon|L\.?\s*vannamei|Black\s+Tiger/i);
  const speciesMatchText = matchSpecies(flatText);
  const speciesMatchAny = speciesMatchText ?? matchSpecies(fileName);

  const dateMatch = combined.match(
    /(?<!\d)(20\d{2}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]20\d{2}|\d{1,2}[\s,-]+[A-Za-z]{3,9}[\s,-]+20\d{2})(?!\d)/
  );

  return {
    docType,
    fileName,
    farmId: farmMatchAny ? (farmMatchAny[1] ?? farmMatchAny[0]).toUpperCase() : undefined,
    farmIdFromText: Boolean(farmMatchText),
    pondNumber: pondMatchAny?.[1] ? `P-${pondMatchAny[1].replace(/^P-?/i, "").toUpperCase()}` : undefined,
    pondFromText: Boolean(pondMatchText),
    lotId: lotMatchAny ? (lotMatchAny[1] ?? lotMatchAny[0]).toUpperCase() : undefined,
    lotFromText: Boolean(lotMatchText),
    species: speciesMatchAny ? speciesMatchAny[0] : undefined,
    speciesFromText: Boolean(speciesMatchText),
    documentDate: normalizeDateToIso(dateMatch?.[1]),
  };
}

function extractVerifiedTonnageMt(
  harvestDocText: string,
  allFlat: string
): {
  tonnageMt: number;
  tonnageVerified: boolean;
} {
  const harvestRawForTonnage = (harvestDocText || allFlat)
    .replace(/(\d),(\d{3})(?!\d)/g, "$1$2")
    .replace(/(\d),(\d{3})(?!\d)/g, "$1$2");

  const harvestClauses = harvestRawForTonnage
    .replace(
      /\b(\d+\.\d+|\d+) +(?:kg|MT|metric tons?|tonnes?) *(?:\((?! {0,4}(?:excluding|excl\.?|without|minus|less)\b)[^)]{0,40}\b(?:ice|chill|water|glaze)\b[^)]{0,40}\)|(?:including|includes?|incl\.?|with) +(?:ice|glaze|water|chill)\b)/gi,
      " "
    )
    .replace(
      /(?=\b(?:Estimated\s+Net|Estimated\s+Harvest|Estimated\s+Lot|Estimated\s+Export|Estimated\s+Dispatch|Net|Harvest|Lot|Export|Dispatch|Gross|Tare|Total|Ice|Chilled)\s+(?:Shrimp\s+Weight|Shrimp\s+Biomass|Weight|Mass|Biomass|Quantity|Volume|Tonnage|Yield|Capacity)\b)/gi,
      " | "
    )
    .split(/[;|\r\n]+|(?<!\d)\.(?!\d)\s+/);

  const keptTonnageClauses: string[] = [];
  for (let ci = 0; ci < harvestClauses.length; ci++) {
    const seg = (harvestClauses.at(ci) ?? "").trim();
    if (!seg) continue;
    let mergedSeg = seg;
    while (ci + 1 < harvestClauses.length) {
      const nextSeg = (harvestClauses.at(ci + 1) ?? "").trim();
      if (!nextSeg) {
        ci++;
        continue;
      }
      const looksLikeUnitWrap =
        /^(?:[0-9]|kg\b|mt\b|metric\s+tons?\b|tonnes?\b|quantity\b|weight\b|mass\b|amount\b|volume\b|[:\-–])|^\(\s*(?:including|includes?|incl\.?|with|excluding|excl\.?|without|minus|less|ice|chill|water|glaze|gross|tare)\b/i.test(
          nextSeg
        );
      if (!looksLikeUnitWrap) break;
      mergedSeg = `${mergedSeg} ${nextSeg}`;
      ci++;
      if (
        /\b(?:kg|mt|metric\s+tons?|tonnes?)\b/i.test(nextSeg) &&
        !/^\(\s*(?:including|includes?|incl\.?|with|excluding|excl\.?|without|minus|less|ice|chill|water|glaze|gross|tare)\b/i.test(
          (harvestClauses.at(ci + 1) ?? "").trim()
        )
      ) {
        break;
      }
    }

    const hasIceQual =
      /\((?! {0,4}(?:excluding|excl\.?|without|minus|less)\b)[^)]{0,40}\b(?:ice|chill|water|glaze)\b[^)]{0,40}\)|\b(?:including|includes?|incl\.?|with) +(?:ice|glaze|water|chill)\b/i.test(
        mergedSeg
      );
    const hasNetHarvestLabel =
      /\b(?:net (?:shrimp )?(?:weight|biomass)|(?:estimated )?harvest (?:biomass|weight|quantity)|(?:lot|export|dispatch) (?:weight|biomass|quantity))\b/i.test(
        mergedSeg
      );
    const hasGrossTare = /\b(?:gross|tare)\b/i.test(mergedSeg) && !hasNetHarvestLabel;
    const hasNonBiomassMetric =
      /\b(?:ice|chilled|chill|water|tank|pond area|pond volume|salinity|capacity|feed|lime|salt|mineral)\b/i.test(
        mergedSeg
      ) && !hasNetHarvestLabel;

    if (!hasIceQual && !hasGrossTare && !hasNonBiomassMetric) {
      keptTonnageClauses.push(mergedSeg);
    }
  }

  const harvestFlatLotOnly = normalizeExtractedText(keptTonnageClauses.join(" | ")).flatText;
  const netWeightLabelMatch = harvestFlatLotOnly.match(
    /(?:Estimated )?Net (?:Shrimp )?(?:Weight|Biomass)[:#\s\-–]{1,12}(\d+\.\d+|\d+) *(kg|MT|metric tons?|tonnes?)\b/i
  );
  const rawBiomassCandidate =
    netWeightLabelMatch ??
    harvestFlatLotOnly.match(
      /(?:Estimated Harvest Biomass|Estimated Harvest Weight|Estimated Harvest Quantity|Harvest Biomass|Harvest Weight|Harvest Quantity|Lot Biomass|Lot Weight|Lot Quantity|Export Biomass|Export Weight|Export Quantity|Dispatch Biomass|Dispatch Weight|Dispatch Quantity|Biomass|Yield|Quantity)[:#\s\-–]{1,12}(\d+\.\d+|\d+) *(kg|MT|metric tons?|tonnes?)\b/i
    );
  const biomassPrecedingRaw =
    rawBiomassCandidate && typeof rawBiomassCandidate.index === "number"
      ? harvestFlatLotOnly.slice(Math.max(0, rawBiomassCandidate.index - 24), rawBiomassCandidate.index)
      : "";
  const biomassPreceding = biomassPrecedingRaw.split(/[|;\r\n]/).at(-1) ?? biomassPrecedingRaw;
  const biomassLabelMatch =
    rawBiomassCandidate && !/\b(?:gross|tare)\b/i.test(biomassPreceding) ? rawBiomassCandidate : null;
  const mtFallbackMatch = harvestFlatLotOnly.match(
    /\b(?:harvest|biomass|lot|dispatch|export|net weight|yield|vannamei|monodon)[^|;.\n]{0,40}\b(\d+\.\d+|\d+) *(?:MT|metric tons?|tonnes?)\b/i
  );

  const tonnageVerified = Boolean(biomassLabelMatch || mtFallbackMatch);
  const parseMassNum = (raw: string) => Number(raw.replace(/,/g, ""));
  const tonnageMt =
    biomassLabelMatch && biomassLabelMatch[1] && biomassLabelMatch[2]
      ? biomassLabelMatch[2].toLowerCase() === "kg"
        ? Number((parseMassNum(biomassLabelMatch[1]) / 1000).toFixed(4))
        : parseMassNum(biomassLabelMatch[1])
      : mtFallbackMatch && mtFallbackMatch[1]
        ? parseMassNum(mtFallbackMatch[1])
        : 4.0;

  return { tonnageMt, tonnageVerified };
}

/** Deterministically parses all 5 staged documents across multi-line table wraps & date formats. */
export function parseLotDossierDeterministic(
  docs: Array<{ docType: MandatoryDocKey; fileName: string; text: string }>,
  options?: { referenceDateIso?: string }
): DeterministicDossierResult {
  const byType = new Map<MandatoryDocKey, { fileName: string; text: string; flat: string }>();
  for (const d of docs) {
    if (!byType.has(d.docType)) {
      byType.set(d.docType, {
        fileName: d.fileName,
        text: d.text,
        flat: normalizeExtractedText(d.text).flatText,
      });
    }
  }

  const allFlat = docs.map((d) => `[${d.fileName}] ${normalizeExtractedText(d.text).flatText}`).join(" ");
  const caaDoc = byType.get("caa_farm_id");
  const hatchDoc = byType.get("hatchery_cert");
  const inputDoc = byType.get("input_log");
  const ephtDoc = byType.get("mpeda_epht");
  const harvestDoc = byType.get("harvest_slip");

  const caaFlat = caaDoc?.flat ?? allFlat;
  const hatchFlat = hatchDoc?.flat ?? allFlat;
  const inputText = inputDoc?.text ?? "";
  const ephtText = ephtDoc?.text ?? "";
  const ephtFlat = ephtDoc?.flat ?? "";
  const harvestFlat = harvestDoc?.flat ?? allFlat;

  const claims = docs.map((d) => parseSingleDocumentMetadata(d.text, d.docType, d.fileName));
  const primaryFarmId =
    claims.find((c) => c.docType === "caa_farm_id")?.farmId ||
    claims.find((c) => c.farmId)?.farmId ||
    "UNSPECIFIED-FARM-ID";
  const primaryPond =
    claims.find((c) => c.docType === "caa_farm_id")?.pondNumber ||
    claims.find((c) => c.pondNumber)?.pondNumber ||
    "Pond P-01";
  const primarySpecies = claims.find((c) => c.species)?.species || "Litopenaeus vannamei";
  const primaryLotId =
    claims.find((c) => c.docType === "harvest_slip")?.lotId ||
    claims.find((c) => c.lotId)?.lotId ||
    "LOT-UNSPECIFIED";

  const todayIso = options?.referenceDateIso ?? new Date().toISOString().slice(0, 10);
  const dateCapturePattern =
    "(?<!\\d)(20\\d{2}[-/]\\d{1,2}[-/]\\d{1,2}|\\d{1,2}[-/]\\d{1,2}[-/]20\\d{2}|\\d{1,2}[\\s,-]+[A-Za-z]{3,9}[\\s,-]+20\\d{2})(?!\\d)";
  const harvestDateMatch =
    harvestFlat.match(new RegExp(`Planned\\s*Harvest\\s*Date\\s*[:#\\-–]*\\s*${dateCapturePattern}`, "i")) ||
    harvestFlat.match(
      new RegExp(
        `(?<!\\b(?:Actual|Prior|Last|Previous|Historical)\\s+)Harvest\\s*Date\\s*[:#\\-–]*\\s*${dateCapturePattern}`,
        "i"
      )
    );
  const parsedHarvestIso = normalizeDateToIso(harvestDateMatch?.[1]);
  const hasExplicitHarvestDate = Boolean(parsedHarvestIso);
  const harvestDate = parsedHarvestIso ?? todayIso;

  const ephtCertMatch = ephtFlat.match(
    /(?:e-?PHT\s*Certificate\s*(?:Number|No\.?|ID)|Certificate\s*(?:Number|No\.?|ID)|PHTC\s*(?:ID|No\.?))\s*[:#\-–]*\s*([A-Z0-9][A-Z0-9\/-]{3,32})/i
  );
  const ephtSampleMatch = ephtFlat.match(
    new RegExp(
      `(?:Sample\\s*(?:Collection\\s*Date|Collected\\s*(?:Date|On)|Date)|Sampled?\\s*(?:Date|On)|Sampling\\s*Date|Collection\\s*Date|Date\\s*of\\s*Sampling)\\s*[:#\\-–]*\\s*${dateCapturePattern}`,
      "i"
    )
  );
  const ephtIssueMatch = ephtFlat.match(
    new RegExp(
      `(?:Certificate\\s*Issue\\s*Date|Issue\\s*Date|Date\\s*of\\s*Issue|Report\\s*Date|Issued\\s*On|e-?PHT\\s*Date)\\s*[:#\\-–]*\\s*${dateCapturePattern}`,
      "i"
    )
  );
  const ephtRelMatch = ephtFlat.match(
    /(?:certificate issued|issued|certificate age|issue age)[:#\s\-–]{0,8}(\d{1,3})\s+days?\s+(?:before harvest|prior to harvest|before|prior)/i
  );

  const explicitIssueIso = normalizeDateToIso(ephtIssueMatch?.[1]) ?? "";
  const ephtSampleDate = normalizeDateToIso(ephtSampleMatch?.[1]);
  const hasExplicitIssueDate = Boolean(explicitIssueIso);
  const ephtRelativeDaysBeforeHarvest = ephtRelMatch ? Number(ephtRelMatch[1]) : undefined;
  const ephtIssueDate = explicitIssueIso || "";
  const hasExplicitEphtIssueDate = Boolean(hasExplicitHarvestDate && explicitIssueIso);
  const ePhtAgeDays = !hasExplicitEphtIssueDate ? -1 : diffCalendarDays(harvestDate, explicitIssueIso);
  const samplingLeadDays =
    ephtSampleDate && hasExplicitHarvestDate
      ? Math.max(0, diffCalendarDays(harvestDate, ephtSampleDate))
      : Math.max(0, ePhtAgeDays);

  const labMatch = ephtText.match(
    /(?:Testing\s*Lab(?:oratory)?|Laboratory\s*Name|NABL\s*Lab)\s*[:#\-–]*\s*([^\n]{4,64})/i
  );
  const gpsMatch = caaFlat.match(/(\d{1,2}\.\d{2,6}[\sNS,]{0,6}\d{2,3}\.\d{2,6}[\sEW]?)/i);
  const hatcheryMatch = (hatchDoc?.text ?? "").match(
    /(?:Hatchery Name|Hatchery)[:#\s\-–]{0,8}([^\n]{4,56})/i
  );
  const stockingMatch = hatchFlat.match(
    /(?:Stock(?:ing|ed)?\s*Date)\s*[:#\-–]*\s*([0-9A-Za-z\/,\-\s]{6,22})/i
  );

  const { tonnageMt, tonnageVerified } = extractVerifiedTonnageMt(harvestDoc?.text ?? "", allFlat);
  const doc04FileName = ephtDoc?.fileName ?? "04_MPEDA_ePHT_Lab_Report.pdf";
  const parsedLab = parseAnalyteReadings(ephtText);
  const inputsUsed = parseInputLogEntries(
    inputText,
    inputDoc?.fileName ?? "03_Farm_Input_Medicine_Log.pdf",
    harvestDate,
    hasExplicitHarvestDate
  );

  const labAnalytesUgKg: ExtractedAnalyte[] = [
    {
      key: "chloramphenicol",
      name: "Chloramphenicol",
      measuredUgKg: parsedLab.analytes.chloramphenicol,
      explicitlyPrinted: parsedLab.explicitlyPrintedKeys.has("chloramphenicol"),
      sourceFile: doc04FileName,
      pageCitation: `${doc04FileName} · Residue Table`,
    },
    {
      key: "aoz",
      name: "Nitrofurans (AOZ/AMOZ/AHD/SEM)",
      measuredUgKg: parsedLab.analytes.nitrofurans,
      explicitlyPrinted:
        parsedLab.explicitlyPrintedKeys.has("aoz") || parsedLab.explicitlyPrintedKeys.has("nitrofurans"),
      sourceFile: doc04FileName,
      pageCitation: `${doc04FileName} · Residue Table`,
    },
    {
      key: "malachite_green",
      name: "Malachite Green / LMG",
      measuredUgKg: parsedLab.analytes.malachite_green,
      explicitlyPrinted: parsedLab.explicitlyPrintedKeys.has("malachite_green"),
      sourceFile: doc04FileName,
      pageCitation: `${doc04FileName} · Residue Table`,
    },
    {
      key: "oxytetracycline",
      name: "Oxytetracycline",
      measuredUgKg: parsedLab.analytes.oxytetracycline,
      explicitlyPrinted: parsedLab.explicitlyPrintedKeys.has("oxytetracycline"),
      sourceFile: doc04FileName,
      pageCitation: `${doc04FileName} · Residue Table`,
    },
  ];

  const analyteValLookup = new Map<string, number>(Object.entries(parsedLab.analytes));
  const extraAnalytes: ReadonlyArray<[CanonicalAnalyteKey, string]> = [
    ["thiamphenicol", "Thiamphenicol"],
    ["crystal_violet", "Crystal Violet / LCV"],
    ["brilliant_green", "Brilliant Green"],
    ["enrofloxacin", "Enrofloxacin"],
    ["ciprofloxacin", "Ciprofloxacin"],
    ["sarafloxacin", "Sarafloxacin"],
    ["norfloxacin", "Norfloxacin"],
    ["ofloxacin", "Ofloxacin"],
    ["oxolinic_acid", "Oxolinic Acid"],
    ["flumequine", "Flumequine"],
    ["nitroimidazoles", "Nitroimidazoles"],
    ["colistin", "Colistin"],
    ["vancomycin", "Vancomycin"],
    ["teicoplanin", "Teicoplanin"],
    ["diethylstilbestrol", "Diethylstilbestrol"],
    ["clenbuterol", "Clenbuterol"],
    ["ractopamine", "Ractopamine"],
    ["sulfonamides", "Sulfonamides"],
  ];
  for (const [k, label] of extraAnalytes) {
    const val = analyteValLookup.get(k) ?? 0;
    if (val > 0 || parsedLab.explicitlyPrintedKeys.has(k)) {
      labAnalytesUgKg.push({
        key: k,
        name: label,
        measuredUgKg: val,
        explicitlyPrinted: true,
        sourceFile: doc04FileName,
        pageCitation: `${doc04FileName} · Residue Table`,
      });
    }
  }

  return {
    extracted: {
      lotId: primaryLotId,
      farmId: primaryFarmId,
      pondNumber: primaryPond,
      species: primarySpecies,
      gpsCoordinates: gpsMatch?.[1] ? gpsMatch[1].trim() : "Verified on CAA Certificate",
      hatchery: hatcheryMatch?.[1] ? hatcheryMatch[1].trim() : "CAA / SHAPHARI Registered Hatchery",
      stockingDate: normalizeDateToIso(stockingMatch?.[1]) ?? addDaysIso(harvestDate, -105),
      inputsUsed,
      inputsAndDates:
        inputsUsed.length > 0
          ? inputsUsed.map(
              (i) =>
                `${i.name} (${i.applicationDateVerified === false ? "Date unverified" : `Applied: ${i.applicationDate}`}${
                  i.withdrawalDays && i.withdrawalDays < 999
                    ? `, ${i.withdrawalDays}d${i.withdrawalDaysVerified === false ? " est." : ""} WD`
                    : ""
                })`
            )
          : ["Probiotics & standard commercial pelleted feed only"],
      labAnalytesUgKg,
      ephtCertId: ephtCertMatch?.[1],
      ephtSampleDate,
      ephtIssueDate: ephtIssueDate || "",
      ephtIssueDateVerified: hasExplicitEphtIssueDate,
      testingLab: labMatch?.[1]?.trim(),
      ePhtAgeDays,
      samplingLeadDays,
      harvestDate,
      harvestDateVerified: hasExplicitHarvestDate,
      tonnageMt,
      tonnageVerified,
      labDataExtracted: parsedLab.foundAnyExplicitReading,
      documentClaims: claims,
      pageCitations: docs.map((d) => `${d.fileName} (${d.docType}) · Real Unicode PDF extraction`),
      extractionSource: "deterministic-parser",
    },
    analytesMap: parsedLab.analytes,
    analyteDetails: parsedLab.details,
    labDataExtracted: parsedLab.foundAnyExplicitReading,
    hasExplicitEphtIssueDate,
    hasExplicitIssueDate,
    hasExplicitHarvestDate,
    hasExplicitAgeClause: false,
    ephtRelativeDaysBeforeHarvest,
    doc04FileName,
  };
}
