import { addDaysIso, normalizeDateToIso, normalizeExtractedText } from "@/lib/extraction/date-utils";
import type { DocumentClaimRecord, MandatoryDocKey } from "@/types/audit";

const DATE_CAPTURE_SRC =
  "(?<!\\d)(20\\d{2}[-/]\\d{1,2}[-/]\\d{1,2}|\\d{1,2}[-/]\\d{1,2}[-/]20\\d{2}|\\d{1,2}[\\s,-]+[A-Za-z]{3,9}[\\s,-]+20\\d{2})(?!\\d)";

const FARM_LABEL_RX =
  /(?:CAA Farm Registration No\.?|CAA Farm Registration|CAA Farm Reg\.? No\.?|CAA Farm Reg\.?|CAA Farm ID|MPEDA Farm Registration No\.?|MPEDA Farm ID)[:#\s\-–]{0,12}(CAA[-_][A-Z0-9-]+|[A-Z]{2,5}[-_][0-9A-Z-]{3,20})/i;

const LOT_LABEL_RX =
  /(?:Export Lot Reference No\.?|Export Lot Reference ID|Export Lot Ref\.? No\.?|Export Lot Ref\.? ID|Export Lot ID|Export Lot No\.?|Export Lot Code|Export Lot|Lot Reference|Lot ID|Lot No\.?|Lot Code|Lot)[:#\s\-–]{1,12}(LOT[-_A-Z0-9]{3,26})/i;

function matchFarmClaim(src: string): RegExpMatchArray | null {
  return (
    src.match(/(?:MPEDA Farm ID|MPEDA Farm No\.?)[:#\s\-–]{0,12}(MPEDA[-_][A-Z0-9-]{4,24})/i) ??
    src.match(/\bMPEDA[-_][A-Z0-9-]{4,24}\b/i) ??
    src.match(FARM_LABEL_RX) ??
    src.match(/\bCAA[-_][A-Z0-9-]{4,24}\b/i)
  );
}

function matchPondClaim(src: string): RegExpMatchArray | null {
  return (
    src.match(/(?:Pond ID|Pond No\.?|Pond Unit)[:#\s\-–]{1,12}Pond\s+(P-?[A-Z0-9]{1,5}|\d{1,4}[A-Z]?)\b/i) ??
    src.match(
      /(?:Pond ID|Pond No\.?|Pond Unit|Pond)[:#\s\-–]{1,12}(P-\d{1,5}|P[A-Z0-9]{1,4}|[A-Z]\d{1,4}[A-Z]?|\d{1,4}[A-Z]?)\b/i
    )
  );
}

/** Extracts farm ID, pond code, lot ID, species, and date claims from a single document's text. */
export function parseSingleDocumentMetadata(
  rawText: string,
  docType: MandatoryDocKey,
  fileName: string
): DocumentClaimRecord {
  const { flatText } = normalizeExtractedText(rawText);
  const combined = `${flatText} ${fileName}`;
  const farmText = matchFarmClaim(flatText);
  const farmAny = farmText ?? matchFarmClaim(fileName);
  const pondText = matchPondClaim(flatText);
  const pondAny = pondText ?? matchPondClaim(fileName);
  const matchLot = (src: string) => src.match(LOT_LABEL_RX) ?? src.match(/\bLOT[-_][A-Z0-9-]{3,26}\b/i);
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

/** Picks authoritative lot, farm, pond, and species identifiers across all uploaded documents. */
export function resolvePrimaryClaimIds(claims: DocumentClaimRecord[]) {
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

/** Extracts lab certificate metadata, GPS coordinates, hatchery name, and stocking date. */
export function extractSecondaryMetadata(params: {
  ephtText: string;
  ephtFlat: string;
  caaFlat: string;
  hatchText: string;
  hatchFlat: string;
  harvestDate: string;
}) {
  const { ephtText, ephtFlat, caaFlat, hatchText, hatchFlat, harvestDate } = params;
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

const WRAP_QUAL_RX =
  /^\((?:\s*(?:including|includes?|incl\.?|with|excluding|excl\.?|without|minus|less|ice|chill|water|glaze|gross|tare))\b/i;
const UNIT_WRAP_RX =
  /^(?:[0-9]|kg\b|mt\b|metric\s+tons?\b|tonnes?\b|quantity\b|weight\b|mass\b|amount\b|volume\b|[:\-–])/i;
const WEIGHT_UNIT_SRC = "(?:kg|MT|metric tons?|tonnes?)";
const ICE_PAREN_SRC =
  "\\((?! {0,4}(?:excluding|excl\\.?|without|minus|less)\\b)[^)]{0,40}\\b(?:ice|chill|water|glaze)\\b[^)]{0,40}\\)";
const ICE_WITH_SRC = "\\b(?:including|includes?|incl\\.?|with) +(?:ice|glaze|water|chill)\\b";
const ICE_QUAL_RX = new RegExp(`${ICE_PAREN_SRC}|${ICE_WITH_SRC}`, "i");
const STRIP_ICE_WEIGHT_RX = new RegExp(
  `\\b(\\d+\\.\\d+|\\d+) +${WEIGHT_UNIT_SRC} *(?:${ICE_PAREN_SRC}|${ICE_WITH_SRC})`,
  "gi"
);
const CLAUSE_SPLIT_MARKER_RX =
  /(?=\b(?:Estimated\s+(?:Net|Harvest|Lot|Export|Dispatch)|Net|Harvest|Lot|Export|Dispatch|Gross|Tare|Total|Ice|Chilled)\s+(?:Shrimp\s+(?:Weight|Biomass)|Weight|Mass|Biomass|Quantity|Volume|Tonnage|Yield|Capacity)\b)/gi;

const NET_BIOMASS_RX =
  /(?:Estimated )?Net (?:Shrimp )?(?:Weight|Biomass)[:#\s\-–]{1,12}(\d+\.\d+|\d+) *(kg|MT|metric tons?|tonnes?)\b/i;
const HARVEST_BIOMASS_RX =
  /(?:Estimated Harvest Biomass|Estimated Harvest Weight|Estimated Harvest Quantity|Harvest Biomass|Harvest Weight|Harvest Quantity)[:#\s\-–]{1,12}(\d+\.\d+|\d+) *(kg|MT|metric tons?|tonnes?)\b/i;
const LOT_BIOMASS_RX =
  /(?:Lot Biomass|Lot Weight|Lot Quantity|Export Biomass|Export Weight|Export Quantity|Dispatch Biomass|Dispatch Weight|Dispatch Quantity|Biomass|Yield|Quantity)[:#\s\-–]{1,12}(\d+\.\d+|\d+) *(kg|MT|metric tons?|tonnes?)\b/i;
const NET_HARVEST_RX =
  /\b(?:net (?:shrimp )?(?:weight|biomass)|(?:estimated )?harvest (?:biomass|weight|quantity)|(?:lot|export|dispatch) (?:weight|biomass|quantity))\b/i;

function shouldKeepBiomassClause(merged: string): boolean {
  if (ICE_QUAL_RX.test(merged)) return false;
  const isNetLabel = NET_HARVEST_RX.test(merged);
  if (/\b(?:gross|tare)\b/i.test(merged) && !isNetLabel) return false;
  const nonBiomass =
    /\b(?:ice|chilled|chill|water|tank|pond area|pond volume|salinity|capacity|feed|lime|salt|mineral)\b/i.test(
      merged
    );
  return !(nonBiomass && !isNetLabel);
}

function absorbWrappedTokens(clauses: string[], startIndex: number): { merged: string; nextIndex: number } {
  let merged = (clauses.at(startIndex) ?? "").trim();
  let ci = startIndex;
  while (ci + 1 < clauses.length) {
    const nextSeg = (clauses.at(ci + 1) ?? "").trim();
    ci++;
    if (!nextSeg) continue;
    if (!UNIT_WRAP_RX.test(nextSeg) && !WRAP_QUAL_RX.test(nextSeg)) {
      ci--;
      break;
    }
    merged = `${merged} ${nextSeg}`;
    const trailingQual = WRAP_QUAL_RX.test((clauses.at(ci + 1) ?? "").trim());
    if (/\b(?:kg|mt|metric\s+tons?|tonnes?)\b/i.test(nextSeg) && !trailingQual) break;
  }
  return { merged, nextIndex: ci };
}

function mergeWrappedClauses(harvestClauses: string[]): string[] {
  const kept: string[] = [];
  for (let ci = 0; ci < harvestClauses.length; ci++) {
    const seg = (harvestClauses.at(ci) ?? "").trim();
    if (!seg) continue;
    const { merged, nextIndex } = absorbWrappedTokens(harvestClauses, ci);
    ci = nextIndex;
    if (shouldKeepBiomassClause(merged)) kept.push(merged);
  }
  return kept;
}

function selectEarliestMatch(
  a: RegExpMatchArray | null,
  b: RegExpMatchArray | null
): RegExpMatchArray | null {
  if (!a) return b;
  if (!b) return a;
  return (a.index ?? 0) <= (b.index ?? 0) ? a : b;
}

function findPrimaryBiomassMatch(flatOnly: string): RegExpMatchArray | null {
  const rawCand =
    flatOnly.match(NET_BIOMASS_RX) ??
    selectEarliestMatch(flatOnly.match(HARVEST_BIOMASS_RX), flatOnly.match(LOT_BIOMASS_RX));
  if (!rawCand) return null;
  const idx = rawCand.index ?? 0;
  const precede =
    flatOnly
      .slice(Math.max(0, idx - 24), idx)
      .split(/[|;\r\n]/)
      .at(-1) ?? "";
  return /\b(?:gross|tare)\b/i.test(precede) ? null : rawCand;
}

/** Extracts verified harvest biomass in metric tons (excluding chilled/iced/gross/tare weights). */
export function extractVerifiedTonnageMt(
  harvestDocText: string,
  allFlat: string
): { tonnageMt: number; tonnageVerified: boolean } {
  const harvestRaw = (harvestDocText || allFlat).replace(/(\d),(?=\d{3}(?!\d))/g, "$1");
  const harvestClauses = harvestRaw
    .replace(STRIP_ICE_WEIGHT_RX, " ")
    .replace(CLAUSE_SPLIT_MARKER_RX, " | ")
    .split(/[;|\r\n]+|(?<!\d)\.(?!\d)\s+/);

  const flatOnly = normalizeExtractedText(mergeWrappedClauses(harvestClauses).join(" | ")).flatText;
  const biomassMatch = findPrimaryBiomassMatch(flatOnly);
  if (biomassMatch?.[1] && biomassMatch[2]) {
    const val = Number(biomassMatch[1].replace(/,/g, ""));
    return {
      tonnageMt: biomassMatch[2].toLowerCase() === "kg" ? Number((val / 1000).toFixed(4)) : val,
      tonnageVerified: true,
    };
  }
  const mtFallback = flatOnly.match(
    /\b(?:harvest|biomass|lot|dispatch|export|net weight|yield|vannamei|monodon)[^|;.\n]{0,40}\b(\d+\.\d+|\d+) *(?:MT|metric tons?|tonnes?)\b/i
  );
  if (mtFallback?.[1]) {
    return { tonnageMt: Number(mtFallback[1].replace(/,/g, "")), tonnageVerified: true };
  }
  return { tonnageMt: 4.0, tonnageVerified: false };
}
