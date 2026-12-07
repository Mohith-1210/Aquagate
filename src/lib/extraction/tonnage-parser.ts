import { normalizeExtractedText } from "@/lib/extraction/date-utils";

const WRAP_QUAL_RX =
  /^\((?:\s*(?:including|includes?|incl\.?|with|excluding|excl\.?|without|minus|less|ice|chill|water|glaze|gross|tare))\b/i;
const UNIT_WRAP_RX =
  /^(?:[0-9]|kg\b|mt\b|metric\s+tons?\b|tonnes?\b|quantity\b|weight\b|mass\b|amount\b|volume\b|[:\-–])/i;
const ICE_QUAL_RX =
  /\((?! {0,4}(?:excluding|excl\.?|without|minus|less)\b)[^)]{0,40}\b(?:ice|chill|water|glaze)\b[^)]{0,40}\)|\b(?:including|includes?|incl\.?|with) +(?:ice|glaze|water|chill)\b/i;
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

function mergeWrappedClauses(harvestClauses: string[]): string[] {
  const kept: string[] = [];
  for (let ci = 0; ci < harvestClauses.length; ci++) {
    const seg = (harvestClauses.at(ci) ?? "").trim();
    if (!seg) continue;
    let merged = seg;
    while (ci + 1 < harvestClauses.length) {
      const nextSeg = (harvestClauses.at(ci + 1) ?? "").trim();
      if (!nextSeg) {
        ci++;
        continue;
      }
      if (!UNIT_WRAP_RX.test(nextSeg) && !WRAP_QUAL_RX.test(nextSeg)) break;
      merged = `${merged} ${nextSeg}`;
      ci++;
      const trailingQual = WRAP_QUAL_RX.test((harvestClauses.at(ci + 1) ?? "").trim());
      if (/\b(?:kg|mt|metric\s+tons?|tonnes?)\b/i.test(nextSeg) && !trailingQual) break;
    }
    if (shouldKeepBiomassClause(merged)) kept.push(merged);
  }
  return kept;
}

/** Extracts verified harvest biomass in metric tons (excluding chilled/iced/gross/tare weights). */
export function extractVerifiedTonnageMt(
  harvestDocText: string,
  allFlat: string
): { tonnageMt: number; tonnageVerified: boolean } {
  const harvestRaw = (harvestDocText || allFlat)
    .replace(/(\d),(\d{3})(?!\d)/g, "$1$2")
    .replace(/(\d),(\d{3})(?!\d)/g, "$1$2");
  const harvestClauses = harvestRaw
    .replace(
      /\b(\d+\.\d+|\d+) +(?:kg|MT|metric tons?|tonnes?) *(?:\((?! {0,4}(?:excluding|excl\.?|without|minus|less)\b)[^)]{0,40}\b(?:ice|chill|water|glaze)\b[^)]{0,40}\)|(?:including|includes?|incl\.?|with) +(?:ice|glaze|water|chill)\b)/gi,
      " "
    )
    .replace(
      /(?=\b(?:Estimated\s+Net|Estimated\s+Harvest|Estimated\s+Lot|Estimated\s+Export|Estimated\s+Dispatch|Net|Harvest|Lot|Export|Dispatch|Gross|Tare|Total|Ice|Chilled)\s+(?:Shrimp\s+Weight|Shrimp\s+Biomass|Weight|Mass|Biomass|Quantity|Volume|Tonnage|Yield|Capacity)\b)/gi,
      " | "
    )
    .split(/[;|\r\n]+|(?<!\d)\.(?!\d)\s+/);

  const flatOnly = normalizeExtractedText(mergeWrappedClauses(harvestClauses).join(" | ")).flatText;
  const rawCand =
    flatOnly.match(
      /(?:Estimated )?Net (?:Shrimp )?(?:Weight|Biomass)[:#\s\-–]{1,12}(\d+\.\d+|\d+) *(kg|MT|metric tons?|tonnes?)\b/i
    ) ??
    flatOnly.match(
      /(?:Estimated Harvest Biomass|Estimated Harvest Weight|Estimated Harvest Quantity|Harvest Biomass|Harvest Weight|Harvest Quantity|Lot Biomass|Lot Weight|Lot Quantity|Export Biomass|Export Weight|Export Quantity|Dispatch Biomass|Dispatch Weight|Dispatch Quantity|Biomass|Yield|Quantity)[:#\s\-–]{1,12}(\d+\.\d+|\d+) *(kg|MT|metric tons?|tonnes?)\b/i
    );

  const idx = rawCand?.index ?? -1;
  const precedeRaw = idx >= 0 ? flatOnly.slice(Math.max(0, idx - 24), idx) : "";
  const precede = precedeRaw.split(/[|;\r\n]/).at(-1) ?? precedeRaw;
  const biomassMatch = rawCand && !/\b(?:gross|tare)\b/i.test(precede) ? rawCand : null;
  const mtFallback = flatOnly.match(
    /\b(?:harvest|biomass|lot|dispatch|export|net weight|yield|vannamei|monodon)[^|;.\n]{0,40}\b(\d+\.\d+|\d+) *(?:MT|metric tons?|tonnes?)\b/i
  );

  if (biomassMatch?.[1] && biomassMatch[2]) {
    const val = Number(biomassMatch[1].replace(/,/g, ""));
    return {
      tonnageMt: biomassMatch[2].toLowerCase() === "kg" ? Number((val / 1000).toFixed(4)) : val,
      tonnageVerified: true,
    };
  }
  if (mtFallback?.[1]) {
    return { tonnageMt: Number(mtFallback[1].replace(/,/g, "")), tonnageVerified: true };
  }
  return { tonnageMt: 4.0, tonnageVerified: false };
}
