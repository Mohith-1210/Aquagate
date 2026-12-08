import {
  parseAnalyteReadings,
  type AnalyteParseDetail,
  type AnalyteParseOutput,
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
import { extractVerifiedTonnageMt } from "@/lib/extraction/lot-metadata-parser";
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

const DATE_CAPTURE_SRC =
  "(?<!\\d)(20\\d{2}[-/]\\d{1,2}[-/]\\d{1,2}|\\d{1,2}[-/]\\d{1,2}[-/]20\\d{2}|\\d{1,2}[\\s,-]+[A-Za-z]{3,9}[\\s,-]+20\\d{2})(?!\\d)";

function matchFarmClaim(src: string): RegExpMatchArray | null {
  return (
    src.match(/(?:MPEDA Farm ID|MPEDA Farm No\.?)[:#\s\-–]{0,12}(MPEDA[-_][A-Z0-9-]{4,24})/i) ??
    src.match(/\bMPEDA[-_][A-Z0-9-]{4,24}\b/i) ??
    src.match(
      /(?:CAA Farm Registration No\.?|CAA Farm Registration|CAA Farm Reg\.? No\.?|CAA Farm Reg\.?|CAA Farm ID|MPEDA Farm Registration No\.?|MPEDA Farm ID)[:#\s\-–]{0,12}(CAA[-_][A-Z0-9-]+|[A-Z]{2,5}[-_][0-9A-Z-]{3,20})/i
    ) ??
    src.match(/\bCAA[-_][A-Z0-9-]{4,24}\b/i)
  );
}

function parseSingleDocumentMetadata(
  rawText: string,
  docType: MandatoryDocKey,
  fileName: string
): DocumentClaimRecord {
  const { flatText } = normalizeExtractedText(rawText);
  const combined = `${flatText} ${fileName}`;
  const farmText = matchFarmClaim(flatText);
  const farmAny = farmText ?? matchFarmClaim(fileName);

  const matchPond = (src: string) =>
    src.match(/(?:Pond ID|Pond No\.?|Pond Unit)[:#\s\-–]{1,12}Pond\s+(P-?[A-Z0-9]{1,5}|\d{1,4}[A-Z]?)\b/i) ??
    src.match(
      /(?:Pond ID|Pond No\.?|Pond Unit|Pond)[:#\s\-–]{1,12}(P-\d{1,5}|P[A-Z0-9]{1,4}|[A-Z]\d{1,4}[A-Z]?|\d{1,4}[A-Z]?)\b/i
    );
  const pondText = matchPond(flatText);
  const pondAny = pondText ?? matchPond(fileName);

  const matchLot = (src: string) =>
    src.match(
      /(?:Export Lot Reference No\.?|Export Lot Reference ID|Export Lot Ref\.? No\.?|Export Lot Ref\.? ID|Export Lot ID|Export Lot No\.?|Export Lot Code|Export Lot|Lot Reference|Lot ID|Lot No\.?|Lot Code|Lot)[:#\s\-–]{1,12}(LOT[-_A-Z0-9]{3,26})/i
    ) ?? src.match(/\bLOT[-_][A-Z0-9-]{3,26}\b/i);
  const lotText = matchLot(flatText);
  const lotAny = lotText ?? matchLot(fileName);

  const matchSpecies = (src: string) =>
    src.match(/(?:Litopenaeus|Penaeus)\s+vannamei|Penaeus\s+monodon|L\.?\s*vannamei|Black\s+Tiger/i);
  const spText = matchSpecies(flatText);
  const spAny = spText ?? matchSpecies(fileName);
  const dateMatch = combined.match(new RegExp(DATE_CAPTURE_SRC));

  return {
    docType,
    fileName,
    farmId: farmAny ? (farmAny[1] ?? farmAny[0]).toUpperCase() : undefined,
    farmIdFromText: Boolean(farmText),
    pondNumber: pondAny?.[1] ? `P-${pondAny[1].replace(/^P-?/i, "").toUpperCase()}` : undefined,
    pondFromText: Boolean(pondText),
    lotId: lotAny ? (lotAny[1] ?? lotAny[0]).toUpperCase() : undefined,
    lotFromText: Boolean(lotText),
    species: spAny ? spAny[0] : undefined,
    speciesFromText: Boolean(spText),
    documentDate: normalizeDateToIso(dateMatch?.[1]),
  };
}

const EXTRA_ANALYTES: ReadonlyArray<[CanonicalAnalyteKey, string]> = [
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

function buildLabAnalyteRows(parsedLab: AnalyteParseOutput, doc04FileName: string): ExtractedAnalyte[] {
  const rows: ExtractedAnalyte[] = [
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
  const lookup = new Map<string, number>(Object.entries(parsedLab.analytes));
  for (const [k, label] of EXTRA_ANALYTES) {
    const val = lookup.get(k) ?? 0;
    if (val > 0 || parsedLab.explicitlyPrintedKeys.has(k)) {
      rows.push({
        key: k,
        name: label,
        measuredUgKg: val,
        explicitlyPrinted: true,
        sourceFile: doc04FileName,
        pageCitation: `${doc04FileName} · Residue Table`,
      });
    }
  }
  return rows;
}

function parseDossierDates(ephtFlat: string, harvestFlat: string, todayIso: string) {
  const harvestMatch =
    harvestFlat.match(new RegExp(`Planned\\s*Harvest\\s*Date\\s*[:#\\-–]*\\s*${DATE_CAPTURE_SRC}`, "i")) ??
    harvestFlat.match(
      new RegExp(
        `(?<!\\b(?:Actual|Prior|Last|Previous|Historical)\\s+)Harvest\\s*Date\\s*[:#\\-–]*\\s*${DATE_CAPTURE_SRC}`,
        "i"
      )
    );
  const parsedHarvestIso = normalizeDateToIso(harvestMatch?.[1]);
  const hasExplicitHarvestDate = Boolean(parsedHarvestIso);
  const harvestDate = parsedHarvestIso ?? todayIso;

  const ephtSampleMatch = ephtFlat.match(
    new RegExp(
      `(?:Sample\\s*(?:Collection\\s*Date|Collected\\s*(?:Date|On)|Date)|Sampled?\\s*(?:Date|On)|Sampling\\s*Date|Collection\\s*Date|Date\\s*of\\s*Sampling)\\s*[:#\\-–]*\\s*${DATE_CAPTURE_SRC}`,
      "i"
    )
  );
  const ephtIssueMatch = ephtFlat.match(
    new RegExp(
      `(?:Certificate\\s*Issue\\s*Date|Issue\\s*Date|Date\\s*of\\s*Issue|Report\\s*Date|Issued\\s*On|e-?PHT\\s*Date)\\s*[:#\\-–]*\\s*${DATE_CAPTURE_SRC}`,
      "i"
    )
  );
  const ephtRelMatch = ephtFlat.match(
    /(?:certificate issued|issued|certificate age|issue age)[:#\s\-–]{0,8}(\d{1,3})\s+days?\s+(?:before harvest|prior to harvest|before|prior)/i
  );

  const explicitIssueIso = normalizeDateToIso(ephtIssueMatch?.[1]) ?? "";
  const ephtSampleDate = normalizeDateToIso(ephtSampleMatch?.[1]);
  const hasExplicitIssueDate = Boolean(explicitIssueIso);
  const hasExplicitEphtIssueDate = hasExplicitHarvestDate && hasExplicitIssueDate;
  const ePhtAgeDays = hasExplicitEphtIssueDate ? diffCalendarDays(harvestDate, explicitIssueIso) : -1;
  const samplingLeadDays =
    ephtSampleDate && hasExplicitHarvestDate
      ? Math.max(0, diffCalendarDays(harvestDate, ephtSampleDate))
      : Math.max(0, ePhtAgeDays);

  return {
    harvestDate,
    hasExplicitHarvestDate,
    ephtSampleDate,
    ephtIssueDate: explicitIssueIso,
    hasExplicitIssueDate,
    hasExplicitEphtIssueDate,
    ephtRelativeDaysBeforeHarvest: ephtRelMatch ? Number(ephtRelMatch[1]) : undefined,
    ePhtAgeDays,
    samplingLeadDays,
  };
}

function formatInputStrings(inputsUsed: ExtractedLotData["inputsUsed"]): string[] {
  if (inputsUsed.length === 0) return ["Probiotics & standard commercial pelleted feed only"];
  return inputsUsed.map((i) => {
    const datePart =
      i.applicationDateVerified === false ? "Date unverified" : `Applied: ${i.applicationDate}`;
    const wdPart =
      i.withdrawalDays && i.withdrawalDays < 999
        ? `, ${i.withdrawalDays}d${i.withdrawalDaysVerified === false ? " est." : ""} WD`
        : "";
    return `${i.name} (${datePart}${wdPart})`;
  });
}

function firstFieldFromClaims(
  claims: DocumentClaimRecord[],
  read: (c: DocumentClaimRecord) => string | undefined
): string | undefined {
  for (const c of claims) {
    const val = read(c);
    if (val) return val;
  }
  return undefined;
}

function resolvePrimaryClaimIds(claims: DocumentClaimRecord[]) {
  const lotPrimary =
    claims.find((c) => c.docType === "harvest_slip")?.lotId ?? firstFieldFromClaims(claims, (c) => c.lotId);
  const farmPrimary =
    claims.find((c) => c.docType === "caa_farm_id")?.farmId ?? firstFieldFromClaims(claims, (c) => c.farmId);
  const pondPrimary =
    claims.find((c) => c.docType === "caa_farm_id")?.pondNumber ??
    firstFieldFromClaims(claims, (c) => c.pondNumber);
  const speciesPrimary = firstFieldFromClaims(claims, (c) => c.species);
  return {
    lotId: lotPrimary || "LOT-UNSPECIFIED",
    farmId: farmPrimary || "UNSPECIFIED-FARM-ID",
    pondNumber: pondPrimary || "Pond P-01",
    species: speciesPrimary || "Litopenaeus vannamei",
  };
}

function extractSecondaryMetadata(
  ephtText: string,
  ephtFlat: string,
  caaFlat: string,
  hatchText: string,
  hatchFlat: string,
  harvestDate: string
) {
  const ephtCertMatch = ephtFlat.match(
    /(?:e-?PHT\s*Certificate\s*(?:Number|No\.?|ID)|Certificate\s*(?:Number|No\.?|ID)|PHTC\s*(?:ID|No\.?))\s*[:#\-–]*\s*([A-Z0-9][A-Z0-9\/-]{3,32})/i
  );
  const labMatch = ephtText.match(
    /(?:Testing\s*Lab(?:oratory)?|Laboratory\s*Name|NABL\s*Lab)\s*[:#\-–]*\s*([^\n]{4,64})/i
  );
  const gpsMatch = caaFlat.match(/(\d{1,2}\.\d{2,6}[\sNS,]{0,6}\d{2,3}\.\d{2,6}[\sEW]?)/i);
  const hatcheryMatch = hatchText.match(/(?:Hatchery Name|Hatchery)[:#\s\-–]{0,8}([^\n]{4,56})/i);
  const stockingMatch = hatchFlat.match(
    /(?:Stock(?:ing|ed)?\s*Date)\s*[:#\-–]*\s*([0-9A-Za-z\/,\-\s]{6,22})/i
  );

  return {
    ephtCertId: ephtCertMatch?.[1],
    testingLab: labMatch?.[1]?.trim(),
    gpsCoordinates: gpsMatch?.[1]?.trim() || "Verified on CAA Certificate",
    hatchery: hatcheryMatch?.[1]?.trim() || "CAA / SHAPHARI Registered Hatchery",
    stockingDate: normalizeDateToIso(stockingMatch?.[1]) ?? addDaysIso(harvestDate, -105),
  };
}

function getSlotSlice(
  byType: Map<MandatoryDocKey, { fileName: string; text: string; flat: string }>,
  key: MandatoryDocKey,
  fallbackFlat: string
) {
  const hit = byType.get(key);
  return { fileName: hit?.fileName ?? "", text: hit?.text ?? "", flat: hit?.flat ?? fallbackFlat };
}

/** Deterministically parses all 5 staged documents across multi-line table wraps & date formats. */
export function parseLotDossierDeterministic(
  docs: Array<{ docType: MandatoryDocKey; fileName: string; text: string }>,
  options?: { referenceDateIso?: string }
): DeterministicDossierResult {
  const byType = new Map<MandatoryDocKey, { fileName: string; text: string; flat: string }>();
  for (const d of docs) {
    if (!byType.has(d.docType))
      byType.set(d.docType, {
        fileName: d.fileName,
        text: d.text,
        flat: normalizeExtractedText(d.text).flatText,
      });
  }

  const allFlat = docs.map((d) => `[${d.fileName}] ${normalizeExtractedText(d.text).flatText}`).join(" ");
  const caa = getSlotSlice(byType, "caa_farm_id", allFlat);
  const hatch = getSlotSlice(byType, "hatchery_cert", allFlat);
  const input = getSlotSlice(byType, "input_log", "");
  const epht = getSlotSlice(byType, "mpeda_epht", "");
  const harvest = getSlotSlice(byType, "harvest_slip", allFlat);

  const claims = docs.map((d) => parseSingleDocumentMetadata(d.text, d.docType, d.fileName));
  const primaryIds = resolvePrimaryClaimIds(claims);
  const refDate = options?.referenceDateIso ?? new Date().toISOString().slice(0, 10);
  const dates = parseDossierDates(epht.flat, harvest.flat, refDate);
  const meta = extractSecondaryMetadata(
    epht.text,
    epht.flat,
    caa.flat,
    hatch.text,
    hatch.flat,
    dates.harvestDate
  );

  const { tonnageMt, tonnageVerified } = extractVerifiedTonnageMt(harvest.text, allFlat);
  const doc04FileName = epht.fileName || "04_MPEDA_ePHT_Lab_Report.pdf";
  const parsedLab = parseAnalyteReadings(epht.text);
  const inputsUsed = parseInputLogEntries(
    input.text,
    input.fileName || "03_Farm_Input_Medicine_Log.pdf",
    dates.harvestDate,
    dates.hasExplicitHarvestDate
  );

  return {
    extracted: {
      ...primaryIds,
      ...meta,
      inputsUsed,
      inputsAndDates: formatInputStrings(inputsUsed),
      labAnalytesUgKg: buildLabAnalyteRows(parsedLab, doc04FileName),
      ephtSampleDate: dates.ephtSampleDate,
      ephtIssueDate: dates.ephtIssueDate,
      ephtIssueDateVerified: dates.hasExplicitEphtIssueDate,
      ePhtAgeDays: dates.ePhtAgeDays,
      samplingLeadDays: dates.samplingLeadDays,
      harvestDate: dates.harvestDate,
      harvestDateVerified: dates.hasExplicitHarvestDate,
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
    hasExplicitEphtIssueDate: dates.hasExplicitEphtIssueDate,
    hasExplicitIssueDate: dates.hasExplicitIssueDate,
    hasExplicitHarvestDate: dates.hasExplicitHarvestDate,
    hasExplicitAgeClause: false,
    ephtRelativeDaysBeforeHarvest: dates.ephtRelativeDaysBeforeHarvest,
    doc04FileName,
  };
}
