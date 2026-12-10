import { CAA_BANNED_INPUT_SPECS } from "@/lib/compliance/caa-ban-registry";
import { addDaysIso, normalizeDateToIso, normalizeExtractedText } from "@/lib/extraction/date-utils";
import { normalizeForDrugAndUnitMatching } from "@/lib/extraction/text-normalizer";
import type { ExtractedInputUsage } from "@/types/audit";

const PERMITTED_INPUT_SUBSTANCES: ReadonlyArray<{
  pattern: RegExp;
  name: string;
  defaultWithdrawalDays: number;
}> = [
  { pattern: /\boxytetracycline\b|\botc\b/i, name: "Oxytetracycline", defaultWithdrawalDays: 14 },
  { pattern: /\bflorfenicol\b/i, name: "Florfenicol", defaultWithdrawalDays: 12 },
  { pattern: /\bsulfadimethoxine\b/i, name: "Sulfadimethoxine", defaultWithdrawalDays: 14 },
  { pattern: /\bsulfamethoxazole\b/i, name: "Sulfamethoxazole", defaultWithdrawalDays: 14 },
];

const SPECIFIC_BANNED_ALIASES: ReadonlyArray<{
  pattern: RegExp;
  name: string;
  defaultWithdrawalDays: number;
}> = [
  {
    pattern: /\bchloramphenicol\b|\bchloram-?vet\b|\bthiamphenicol\b/i,
    name: "Chloramphenicol",
    defaultWithdrawalDays: 999,
  },
  {
    pattern:
      /\bfurazolidone\b|\bfuraltadone\b|\bnitrofurazone\b|\bnitrofurantoin\b|\bnitrofurans?\b|\bnifursol\b|\bdnsh\b|\baoz\b|\bamoz\b|\bahd\b|\bsem\b/i,
    name: "Nitrofurans",
    defaultWithdrawalDays: 999,
  },
  {
    pattern:
      /\bmalachite\s*green\b|\bcrystal\s*violet\b|\bleucocrystal\s+violet\b|\bgentian\s+violet\b|\bbrilliant\s+green\b/i,
    name: "Malachite Green",
    defaultWithdrawalDays: 999,
  },
  { pattern: /\benrofloxacin\b/i, name: "Enrofloxacin", defaultWithdrawalDays: 999 },
  { pattern: /\bciprofloxacin\b/i, name: "Ciprofloxacin", defaultWithdrawalDays: 999 },
  {
    pattern: /\bsarafloxacin\b|\bnorfloxacin\b|\bofloxacin\b|\boxolinic\s+acid\b|\bflumequine\b/i,
    name: "Fluoroquinolones",
    defaultWithdrawalDays: 999,
  },
  {
    pattern: /\bmetronidazole\b|\bdimetridazole\b|\bronidazole\b|\bipronidazole\b|\bnitroimidazoles?\b/i,
    name: "Nitroimidazoles",
    defaultWithdrawalDays: 999,
  },
  {
    pattern:
      /\bcolistin\b|\bvancomycin\b|\bteicoplanin\b|\bmeropenem\b|\bimipenem\b|\bertapenem\b|\bcarbapenems?\b/i,
    name: "Colistin",
    defaultWithdrawalDays: 999,
  },
  ...CAA_BANNED_INPUT_SPECS.filter((s) => s.key === "hormones_beta_agonists").map((s) => ({
    pattern: s.rx,
    name: s.name,
    defaultWithdrawalDays: s.defaultWithdrawalDays,
  })),
];

const TRACKED_INPUT_SUBSTANCES = [...PERMITTED_INPUT_SUBSTANCES, ...SPECIFIC_BANNED_ALIASES];

/** Returns every tracked canonical substance named in a combined input string (or `[trimmed]`). */
export function extractCanonicalInputSubstanceNames(raw: string): string[] {
  const cleaned = raw.trim();
  if (!cleaned) return [];
  const normalized = normalizeForDrugAndUnitMatching(cleaned);
  const matches: string[] = [];
  for (const drug of TRACKED_INPUT_SUBSTANCES) {
    if (drug.pattern.test(normalized) && !matches.includes(drug.name)) {
      matches.push(drug.name);
    }
  }
  return matches.length > 0 ? matches : [cleaned];
}

/** Canonicalizes input substance/brand aliases (e.g. OTC, Chloram-Vet) consistently across parsers. */
export function canonicalizeInputSubstanceName(raw: string): string {
  const names = extractCanonicalInputSubstanceNames(raw);
  return names[0] ?? "";
}

const DATE_REGEX =
  /(?<!\d)(\d{1,2}[\s,-]+[A-Za-z]{3,9}[\s,-]+20\d{2}|20\d{2}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]20\d{2})(?!\d)/i;
const DAYS_AGO_REGEX =
  /(\d{1,3})\s+days?\s+(?:ago|prior to harvest|prior|before harvest)|(\d{1,3})days?\s+(?:ago|before harvest)/i;
const WD_REGEX =
  /(?:with ?drawal period|with ?drawal)[:=\s-]{0,8}(\d{1,3})\s*days?\b|(\d{1,3})[\s-]+days?\s+withdrawal\b|\b(\d{1,3})\s*d[\s-]+WD\b/i;
const DOSAGE_REGEX =
  /\b((?:\d+\.\d+|\d+)\s+(?:mg\/kg|g\/kg|ml\/kg|ppm|mg|g)|(?:\d+\.\d+|\d+)(?:mg\/kg|g\/kg|ml\/kg|ppm|mg|g))\b/i;

const lineHasTrackedDrug = (candidate: string) => {
  const normalized = normalizeForDrugAndUnitMatching(candidate);
  return TRACKED_INPUT_SUBSTANCES.some((d) => d.pattern.test(normalized));
};
const isSectionBreak = (candidate: string) =>
  /^(?:[-=_*]{3,}|SECTION\b|PART\b|NOTE:|SUMMARY\b|SIGNATURE|AUTHORIZED|CERTIFIED)/i.test(candidate.trim());
const hasLineDateEvidence = (candidate: string) =>
  DATE_REGEX.test(candidate) || DAYS_AGO_REGEX.test(candidate);

function shouldSkipNonDrugLine(line: string): boolean {
  if (
    /^\s*(?:no|zero|nil|free\s+of|without|not\s+used|prohibited\s+antibiotics[:\s]*(?:nil|none|not))\b/i.test(
      line
    )
  ) {
    return true;
  }
  return (
    !lineHasTrackedDrug(line) &&
    /\b(?:not used|none used|0 antimicrobials|probiotics & standard feed only|probiotics & feed only|probiotic feed only|standard feed only)\b/i.test(
      line
    )
  );
}

interface AdjacentSearchParams {
  lines: string[];
  adjIdx: number;
  dir: -1 | 1;
  adjHasDate: boolean;
  adjHasWd: boolean;
}

function oppositeNeighborOwnsMeta(params: AdjacentSearchParams): boolean {
  const { lines, adjIdx, dir, adjHasDate, adjHasWd } = params;
  for (let oppOffset = 1; oppOffset <= 3; oppOffset++) {
    const oppLine = lines.at(adjIdx + dir * oppOffset);
    if (oppLine === undefined) return false;
    if (!oppLine.trim()) continue;
    if (lineHasTrackedDrug(oppLine)) {
      return (adjHasDate && !hasLineDateEvidence(oppLine)) || (adjHasWd && !WD_REGEX.test(oppLine));
    }
    if (isSectionBreak(oppLine)) return false;
    const hasMetaToken = hasLineDateEvidence(oppLine) || WD_REGEX.test(oppLine) || DOSAGE_REGEX.test(oppLine);
    if (!hasMetaToken) return false;
  }
  return false;
}

interface LineClaimParams {
  lines: string[];
  adjIdx: number;
  dir: -1 | 1;
  claimedLines: Set<number>;
  lineWantsDate: boolean;
  lineWantsWd: boolean;
}

function canClaimAdjacentLine(params: LineClaimParams): string {
  const { lines, adjIdx, dir, claimedLines, lineWantsDate, lineWantsWd } = params;
  const adjLine = adjIdx >= 0 ? lines.at(adjIdx) : undefined;
  if (!adjLine || claimedLines.has(adjIdx) || lineHasTrackedDrug(adjLine)) return "";
  const adjHasDate = hasLineDateEvidence(adjLine);
  const adjHasWd = WD_REGEX.test(adjLine);
  const ownerNeedsAdj =
    (adjHasDate && lineWantsDate) || (adjHasWd && lineWantsWd) || DOSAGE_REGEX.test(adjLine);
  if (!ownerNeedsAdj || oppositeNeighborOwnsMeta({ lines, adjIdx, dir, adjHasDate, adjHasWd })) {
    return "";
  }
  claimedLines.add(adjIdx);
  return adjLine;
}

function claimAdjacentContextLines(params: {
  lines: string[];
  startLineIdx: number;
  dir: -1 | 1;
  maxClaims: number;
  claimedLines: Set<number>;
  lineWantsDate: boolean;
  lineWantsWd: boolean;
}): string[] {
  const { lines, startLineIdx, dir, maxClaims, claimedLines, lineWantsDate, lineWantsWd } = params;
  const claimed: string[] = [];
  for (let offset = 1; offset <= 3; offset++) {
    const adjIdx = startLineIdx + dir * offset;
    const raw = adjIdx >= 0 ? lines.at(adjIdx) : undefined;
    if (raw === undefined) break;
    if (!raw.trim()) continue;
    if (lineHasTrackedDrug(raw) || isSectionBreak(raw)) break;
    const claimedText = canClaimAdjacentLine({
      lines,
      adjIdx,
      dir,
      claimedLines,
      lineWantsDate,
      lineWantsWd,
    });
    if (!claimedText) break;
    claimed.push(claimedText);
    if (claimed.length >= maxClaims) break;
  }
  return claimed;
}

function pickMatchWithAdjFallback(line: string, adjText: string, rx: RegExp): RegExpMatchArray | null {
  return line.match(rx) ?? adjText.match(rx);
}

function resolveInputTiming(
  line: string,
  adjText: string,
  harvestDateIso: string | undefined,
  harvestDateVerified: boolean
) {
  const rowExplicitDate = line.match(DATE_REGEX);
  const rowDaysAgo = line.match(DAYS_AGO_REGEX);
  const explicitDate = rowExplicitDate ?? (!rowDaysAgo ? adjText.match(DATE_REGEX) : null);
  const daysAgoMatch = rowDaysAgo ?? (!rowExplicitDate ? adjText.match(DAYS_AGO_REGEX) : null);
  const daysAgoNumStr = daysAgoMatch?.[1] ?? daysAgoMatch?.[2];

  const parsedExplicitIso = normalizeDateToIso(explicitDate?.[1]);
  if (parsedExplicitIso) {
    return { isoDate: parsedExplicitIso, applicationDateVerified: true, daysAgoNumStr };
  }
  const hasRelative = Boolean(daysAgoNumStr && harvestDateIso && harvestDateVerified);
  const fallbackIso = harvestDateIso ?? new Date().toISOString().slice(0, 10);
  const isoDate =
    hasRelative && harvestDateIso ? addDaysIso(harvestDateIso, -Number(daysAgoNumStr)) : fallbackIso;
  return { isoDate, applicationDateVerified: hasRelative, daysAgoNumStr };
}

/** Merges two candidate withdrawal periods while strictly preferring explicitly verified durations. */
export function chooseMergedWithdrawalDays(params: {
  prevWd: number | undefined;
  prevVerified: boolean | undefined;
  nextWd: number | undefined;
  nextVerified: boolean | undefined;
}): { withdrawalDays: number | undefined; withdrawalDaysVerified: boolean } {
  const { prevWd, prevVerified, nextWd, nextVerified } = params;
  if (prevVerified && nextVerified) {
    return {
      withdrawalDays: Math.max(prevWd ?? 0, nextWd ?? 0) || prevWd || nextWd,
      withdrawalDaysVerified: true,
    };
  }
  if (nextVerified) return { withdrawalDays: nextWd, withdrawalDaysVerified: true };
  if (prevVerified) return { withdrawalDays: prevWd, withdrawalDaysVerified: true };
  return { withdrawalDays: nextWd ?? prevWd, withdrawalDaysVerified: false };
}

/** Builds a normalized deduplication key across Doc 03 log entries and Gemini reconciler rows. */
export function buildInputDedupeKey(name: string, dateToken: string, dosage?: string | null): string {
  const dosagePart = (dosage ?? "").trim().toLowerCase();
  return `${name}::${dateToken}${dosagePart ? `::${dosagePart}` : ""}`;
}

interface MergeDrugInputParams {
  drug: (typeof TRACKED_INPUT_SUBSTANCES)[number];
  line: string;
  adjText: string;
  sourceFile: string;
  harvestDateIso: string | undefined;
  harvestDateVerified: boolean;
  found: Map<string, ExtractedInputUsage>;
}

function extractExplicitWdDays(wdMatch: RegExpMatchArray | null): number {
  if (!wdMatch) return 0;
  return Number(wdMatch[1] ?? wdMatch[2] ?? wdMatch[3] ?? 0);
}

function mergeInputEntryForDrug(params: MergeDrugInputParams): void {
  const { drug, line, adjText, sourceFile, harvestDateIso, harvestDateVerified, found } = params;
  const timing = resolveInputTiming(line, adjText, harvestDateIso, harvestDateVerified);
  const dosageMatch = pickMatchWithAdjFallback(line, adjText, DOSAGE_REGEX);
  const parsedWd = extractExplicitWdDays(pickMatchWithAdjFallback(line, adjText, WD_REGEX));
  const withdrawalDaysVerified = parsedWd > 0;
  const relPart =
    !timing.applicationDateVerified && timing.daysAgoNumStr ? `:rel-${timing.daysAgoNumStr}` : "";
  const dateToken = timing.applicationDateVerified ? timing.isoDate : `UNVERIFIED${relPart}`;
  const dedupeKey = buildInputDedupeKey(drug.name, dateToken, dosageMatch?.[1]);

  const prev = found.get(dedupeKey);
  const mergedWd = chooseMergedWithdrawalDays({
    prevWd: prev?.withdrawalDays,
    prevVerified: prev?.withdrawalDaysVerified,
    nextWd: withdrawalDaysVerified ? parsedWd : drug.defaultWithdrawalDays,
    nextVerified: withdrawalDaysVerified,
  });
  const relativeDaysBeforeHarvest = timing.daysAgoNumStr
    ? Number(timing.daysAgoNumStr)
    : prev?.relativeDaysBeforeHarvest;

  found.set(dedupeKey, {
    name: drug.name,
    applicationDate: timing.isoDate,
    applicationDateVerified: timing.applicationDateVerified,
    relativeDaysBeforeHarvest,
    dosage: dosageMatch?.[1] ?? prev?.dosage,
    withdrawalDays: mergedWd.withdrawalDays ?? drug.defaultWithdrawalDays,
    withdrawalDaysVerified: mergedWd.withdrawalDaysVerified,
    sourceFile,
    pageCitation: `${sourceFile} · Input Ledger`,
  });
}

function buildAdjacentLineText(lines: string[], i: number, line: string, claimedLines: Set<number>): string {
  const lineWantsDate = !hasLineDateEvidence(line);
  const lineWantsWd = !WD_REGEX.test(line);
  if (!lineWantsDate && !lineWantsWd) return "";
  const prevAdj = claimAdjacentContextLines({
    lines,
    startLineIdx: i,
    dir: -1,
    maxClaims: 1,
    claimedLines,
    lineWantsDate,
    lineWantsWd,
  });
  const nextAdj = claimAdjacentContextLines({
    lines,
    startLineIdx: i,
    dir: 1,
    maxClaims: 2,
    claimedLines,
    lineWantsDate,
    lineWantsWd,
  });
  return [...prevAdj, ...nextAdj].join(" ").replace(/\s+/g, " ").trim();
}

function collectLineDrugHits(
  line: string,
  adjText: string,
  opts: {
    sourceFile: string;
    harvestDateIso: string | undefined;
    harvestDateVerified: boolean;
    found: Map<string, ExtractedInputUsage>;
  }
): void {
  for (const drug of TRACKED_INPUT_SUBSTANCES) {
    const drugHit = drug.pattern.exec(line);
    if (!drugHit) continue;
    const tail28 = line.slice(drugHit.index + drugHit[0].length, drugHit.index + drugHit[0].length + 40);
    if (/^[^\n]{0,28}\b(?:nil|none|not\s+used|zero|no)\b/i.test(tail28)) continue;
    mergeInputEntryForDrug({ drug, line, adjText, ...opts });
  }
}

/** Extracts medication/chemical logs (supporting wrapped table dates & product aliases) from Doc 03. */
export function parseInputLogEntries(
  rawText: string,
  sourceFile: string,
  harvestDateIso?: string,
  harvestDateVerified = true
): ExtractedInputUsage[] {
  if (!rawText || rawText.trim().length === 0) return [];
  const { lineText } = normalizeExtractedText(normalizeForDrugAndUnitMatching(rawText));
  const lines = lineText.split(/\r?\n/);
  const found = new Map<string, ExtractedInputUsage>();
  const claimedContinuationLines = new Set<number>();

  for (let i = 0; i < lines.length; i++) {
    const line = (lines.at(i) ?? "").trim();
    if (!line || shouldSkipNonDrugLine(line) || !lineHasTrackedDrug(line)) continue;
    const adjText = buildAdjacentLineText(lines, i, line, claimedContinuationLines);
    collectLineDrugHits(line, adjText, {
      sourceFile,
      harvestDateIso,
      harvestDateVerified,
      found,
    });
  }
  return Array.from(found.values());
}
