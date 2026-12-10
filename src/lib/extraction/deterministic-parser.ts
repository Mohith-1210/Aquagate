import { parseAnalyteReadings, type CanonicalAnalyteKey } from "@/lib/extraction/analyte-parser";
import {
  addDaysIso,
  diffCalendarDays,
  normalizeDateToIso,
  normalizeExtractedText,
} from "@/lib/extraction/date-utils";
import { extractCanonicalInputSubstanceNames, parseInputLogEntries } from "@/lib/extraction/input-log-parser";
import {
  extractSecondaryMetadata,
  extractVerifiedTonnageMt,
  parseSingleDocumentMetadata,
  resolvePrimaryClaimIds,
} from "@/lib/extraction/lot-metadata-parser";
import type { ExtractedAnalyte, ExtractedLotData, MandatoryDocKey } from "@/types/audit";

export {
  addDaysIso,
  diffCalendarDays,
  extractCanonicalInputSubstanceNames,
  normalizeDateToIso,
  normalizeExtractedText,
  parseAnalyteReadings,
};
export type { CanonicalAnalyteKey };

/** Full deterministic parse output spanning all 5 pre-harvest records prior to Gemini reconciliation. */
export interface DeterministicDossierResult {
  extracted: ExtractedLotData;
  analytesMap: Record<CanonicalAnalyteKey, number>;
  labDataExtracted: boolean;
  hasExplicitIssueDate: boolean;
  hasExplicitHarvestDate: boolean;
  doc04FileName: string;
  ambiguousReadings?: Array<{ analyte: string; raw: string }>;
}

const DATE_CAPTURE_SRC =
  "(?<!\\d)(20\\d{2}[-/]\\d{1,2}[-/]\\d{1,2}|\\d{1,2}[-/]\\d{1,2}[-/]20\\d{2}|\\d{1,2}[\\s,-]+[A-Za-z]{3,9}[\\s,-]+20\\d{2})(?!\\d)";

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

  const explicitIssueIso = normalizeDateToIso(ephtIssueMatch?.[1]) ?? "";
  const ephtSampleDate = normalizeDateToIso(ephtSampleMatch?.[1]);
  const hasExplicitIssueDate = Boolean(explicitIssueIso);
  const ephtIssueDateVerified = hasExplicitHarvestDate && hasExplicitIssueDate;
  const ePhtAgeDays = ephtIssueDateVerified ? diffCalendarDays(harvestDate, explicitIssueIso) : -1;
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
    ephtIssueDateVerified,
    ePhtAgeDays,
    samplingLeadDays,
  };
}

const EXTRA_ANALYTE_LABELS: ReadonlyArray<[CanonicalAnalyteKey, string]> = [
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

interface CoreAnalyteRowSpec {
  mapKey: CanonicalAnalyteKey;
  outputKey: ExtractedAnalyte["key"];
  displayName: string;
}

const CORE_ANALYTE_ROW_SPECS: ReadonlyArray<CoreAnalyteRowSpec> = [
  { mapKey: "chloramphenicol", outputKey: "chloramphenicol", displayName: "Chloramphenicol" },
  {
    mapKey: "nitrofurans",
    outputKey: "aoz",
    displayName: "Nitrofurans (AOZ/AMOZ/AHD/SEM)",
  },
  { mapKey: "malachite_green", outputKey: "malachite_green", displayName: "Malachite Green / LMG" },
  { mapKey: "oxytetracycline", outputKey: "oxytetracycline", displayName: "Oxytetracycline" },
];

/** Builds canonical `ExtractedAnalyte[]` output rows from any canonical analyte map. */
export function buildExtractedAnalyteRows(params: {
  analytesMap: Record<CanonicalAnalyteKey, number>;
  doc04FileName: string;
  citationSuffix: "Residue Table" | "Lab Residue Table";
  isExplicitKey: (outputKey: string, mapKey: CanonicalAnalyteKey, value: number) => boolean;
  includeZeroExplicitExtras?: boolean;
}): ExtractedAnalyte[] {
  const { analytesMap, doc04FileName, citationSuffix, isExplicitKey, includeZeroExplicitExtras } = params;
  const lookup = new Map<string, number>(Object.entries(analytesMap));
  const pageCitation = `${doc04FileName} · ${citationSuffix}`;
  const rows: ExtractedAnalyte[] = CORE_ANALYTE_ROW_SPECS.map((spec) => {
    const measuredUgKg = lookup.get(spec.mapKey) ?? 0;
    return {
      key: spec.outputKey,
      name: spec.displayName,
      measuredUgKg,
      explicitlyPrinted: isExplicitKey(spec.outputKey, spec.mapKey, measuredUgKg),
      sourceFile: doc04FileName,
      pageCitation,
    };
  });

  for (const [k, label] of EXTRA_ANALYTE_LABELS) {
    const val = lookup.get(k) ?? 0;
    const includeZero = includeZeroExplicitExtras && isExplicitKey(k, k, val);
    if (val > 0 || includeZero) {
      rows.push({
        key: k,
        name: label,
        measuredUgKg: val,
        explicitlyPrinted: true,
        sourceFile: doc04FileName,
        pageCitation,
      });
    }
  }
  return rows;
}

/** Formats reconciled antimicrobial/input usages into display bullets for reports and QM briefs. */
export function formatInputUsageSummaries(
  inputsUsed: ExtractedLotData["inputsUsed"],
  fallback: string[] = ["Probiotics & standard commercial pelleted feed only"]
): string[] {
  if (inputsUsed.length === 0) return fallback;
  return inputsUsed.map((i) => {
    const datePart =
      i.applicationDateVerified === false ? "Date unverified" : `Applied: ${i.applicationDate}`;
    const hasWd = Boolean(i.withdrawalDays && i.withdrawalDays < 999);
    const estSuffix = i.withdrawalDaysVerified === false ? " est." : "";
    const wdPart = hasWd ? `, ${i.withdrawalDays}d${estSuffix} WD` : "";
    return `${i.name} (${datePart}${wdPart})`;
  });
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
    if (!byType.has(d.docType)) {
      byType.set(d.docType, {
        fileName: d.fileName,
        text: d.text,
        flat: normalizeExtractedText(d.text).flatText,
      });
    }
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
  const meta = extractSecondaryMetadata({
    ephtText: epht.text,
    ephtFlat: epht.flat,
    caaFlat: caa.flat,
    hatchText: hatch.text,
    hatchFlat: hatch.flat,
    harvestDate: dates.harvestDate,
  });

  const { tonnageMt, tonnageVerified } = extractVerifiedTonnageMt(harvest.text, allFlat);
  const doc04FileName = epht.fileName || "04_MPEDA_ePHT_Lab_Report.pdf";
  const parsedLab = parseAnalyteReadings(epht.text);
  const inputsUsed = parseInputLogEntries(
    input.text,
    input.fileName || "03_Farm_Input_Medicine_Log.pdf",
    dates.harvestDate,
    dates.hasExplicitHarvestDate
  );

  const labAnalytesUgKg = buildExtractedAnalyteRows({
    analytesMap: parsedLab.analytes,
    doc04FileName,
    citationSuffix: "Residue Table",
    includeZeroExplicitExtras: true,
    isExplicitKey: (outputKey, mapKey) =>
      outputKey === "aoz"
        ? parsedLab.explicitlyPrintedKeys.has("aoz") || parsedLab.explicitlyPrintedKeys.has("nitrofurans")
        : parsedLab.explicitlyPrintedKeys.has(mapKey),
  });

  return {
    extracted: {
      ...primaryIds,
      ...meta,
      inputsUsed,
      inputsAndDates: formatInputUsageSummaries(inputsUsed),
      labAnalytesUgKg,
      ephtSampleDate: dates.ephtSampleDate,
      ephtIssueDate: dates.ephtIssueDate,
      ephtIssueDateVerified: dates.ephtIssueDateVerified,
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
    labDataExtracted: parsedLab.foundAnyExplicitReading,
    hasExplicitIssueDate: dates.hasExplicitIssueDate,
    hasExplicitHarvestDate: dates.hasExplicitHarvestDate,
    doc04FileName,
    ambiguousReadings: parsedLab.ambiguousReadings ?? [],
  };
}
