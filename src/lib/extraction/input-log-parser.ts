import { CAA_BANNED_INPUT_SPECS } from "@/lib/compliance/caa-ban-registry";
import { addDaysIso, normalizeDateToIso, normalizeExtractedText } from "@/lib/extraction/date-utils";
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
  const matches: string[] = [];
  for (const drug of TRACKED_INPUT_SUBSTANCES) {
    if (drug.pattern.test(cleaned) && !matches.includes(drug.name)) {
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

/** Extracts medication/chemical logs (supporting wrapped table dates & product aliases) from Doc 03. */
export function parseInputLogEntries(
  rawText: string,
  sourceFile: string,
  harvestDateIso?: string,
  harvestDateVerified = true
): ExtractedInputUsage[] {
  if (!rawText || rawText.trim().length === 0) return [];
  const { lineText } = normalizeExtractedText(rawText);
  const lines = lineText.split(/\r?\n/);
  const found = new Map<string, ExtractedInputUsage>();

  const claimedContinuationLines = new Set<number>();
  const dateRegex =
    /(?<!\d)(\d{1,2}[\s,-]+[A-Za-z]{3,9}[\s,-]+20\d{2}|20\d{2}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]20\d{2})(?!\d)/i;
  const daysAgoRegex =
    /(\d{1,3})\s+days?\s+(?:ago|prior to harvest|prior|before harvest)|(\d{1,3})days?\s+(?:ago|before harvest)/i;
  const wdRegex =
    /(?:with ?drawal period|with ?drawal)[:=\s-]{0,8}(\d{1,3})\s*days?\b|(\d{1,3})[\s-]+days?\s+withdrawal\b|\b(\d{1,3})\s*d[\s-]+WD\b/i;
  const dosageRegex =
    /\b((?:\d+\.\d+|\d+)\s+(?:mg\/kg|g\/kg|ml\/kg|ppm|mg|g)|(?:\d+\.\d+|\d+)(?:mg\/kg|g\/kg|ml\/kg|ppm|mg|g))\b/i;

  for (let i = 0; i < lines.length; i++) {
    const line = (lines.at(i) ?? "").trim();
    if (!line) continue;

    const lineHasTrackedDrug = (candidate: string) =>
      TRACKED_INPUT_SUBSTANCES.some((d) => d.pattern.test(candidate));

    if (
      /^\s*(?:no|zero|nil|free\s+of|without|not\s+used|prohibited\s+antibiotics[:\s]*(?:nil|none|not))\b/i.test(
        line
      ) ||
      (!lineHasTrackedDrug(line) &&
        /\b(?:not used|none used|0 antimicrobials|probiotics & standard feed only|probiotics & feed only|probiotic feed only|standard feed only)\b/i.test(
          line
        ))
    ) {
      continue;
    }

    const isSectionBreak = (candidate: string) =>
      /^(?:[-=_*]{3,}|SECTION\b|PART\b|NOTE:|SUMMARY\b|SIGNATURE|AUTHORIZED|CERTIFIED)/i.test(
        candidate.trim()
      );
    const hasLineDateEvidence = (candidate: string) =>
      dateRegex.test(candidate) || daysAgoRegex.test(candidate);
    const lineWantsDate = !hasLineDateEvidence(line);
    const lineWantsWd = !wdRegex.test(line);

    const canClaimAdj = (adjIdx: number, dir: -1 | 1): string => {
      const adjLine = lines.at(adjIdx);
      if (adjIdx < 0 || !adjLine) return "";
      if (claimedContinuationLines.has(adjIdx) || lineHasTrackedDrug(adjLine)) return "";
      const adjHasDate = hasLineDateEvidence(adjLine);
      const adjHasWd = wdRegex.test(adjLine);
      const adjHasDosage = dosageRegex.test(adjLine);
      const ownerNeedsAdj = (adjHasDate && lineWantsDate) || (adjHasWd && lineWantsWd) || adjHasDosage;
      if (!ownerNeedsAdj) return "";
      for (let oppOffset = 1; oppOffset <= 3; oppOffset++) {
        const oppositeNeighbor = adjIdx + dir * oppOffset;
        const oppLine = oppositeNeighbor >= 0 ? lines.at(oppositeNeighbor) : undefined;
        if (oppLine === undefined) break;
        if (!oppLine.trim()) continue;
        if (lineHasTrackedDrug(oppLine)) {
          const oppNeedsDate = adjHasDate && !hasLineDateEvidence(oppLine);
          const oppNeedsWd = adjHasWd && !wdRegex.test(oppLine);
          if (oppNeedsDate || oppNeedsWd) return "";
          break;
        }
        if (isSectionBreak(oppLine)) break;
        const oppIsMetaLine =
          hasLineDateEvidence(oppLine) || wdRegex.test(oppLine) || dosageRegex.test(oppLine);
        if (!oppIsMetaLine) break;
      }
      claimedContinuationLines.add(adjIdx);
      return adjLine;
    };

    const claimDirAdj = (dir: -1 | 1, maxClaims: number): string[] => {
      const claimed: string[] = [];
      for (let offset = 1; offset <= 3; offset++) {
        const idx = i + dir * offset;
        const raw = idx >= 0 ? lines.at(idx) : undefined;
        if (raw === undefined) break;
        if (!raw.trim()) continue;
        if (lineHasTrackedDrug(raw) || isSectionBreak(raw)) break;
        const claimedText = canClaimAdj(idx, dir);
        if (!claimedText) break;
        claimed.push(claimedText);
        if (claimed.length >= maxClaims) break;
      }
      return claimed;
    };

    const lineNeedsMeta = lineWantsDate || lineWantsWd;
    const prevAdjList = lineHasTrackedDrug(line) && lineNeedsMeta ? claimDirAdj(-1, 1) : [];
    const nextAdjList = lineHasTrackedDrug(line) && lineNeedsMeta ? claimDirAdj(1, 2) : [];
    const adjText = [...prevAdjList, ...nextAdjList].join(" ").replace(/\s+/g, " ").trim();

    for (const drug of TRACKED_INPUT_SUBSTANCES) {
      const drugHit = drug.pattern.exec(line);
      if (!drugHit) continue;
      const tail28 = line.slice(drugHit.index + drugHit[0].length, drugHit.index + drugHit[0].length + 40);
      if (/^[^\n]{0,28}\b(?:nil|none|not\s+used|zero|no)\b/i.test(tail28)) continue;

      const rowExplicitDate = line.match(dateRegex);
      const rowDaysAgo = line.match(daysAgoRegex);
      const rowHasOwnDate = Boolean(rowExplicitDate || rowDaysAgo);
      const explicitDate = rowExplicitDate ?? (!rowHasOwnDate ? adjText.match(dateRegex) : null) ?? null;
      const daysAgoMatch = rowDaysAgo ?? (!rowHasOwnDate ? adjText.match(daysAgoRegex) : null);
      const daysAgoNumStr = daysAgoMatch?.[1] ?? daysAgoMatch?.[2];
      const wdMatch = line.match(wdRegex) ?? adjText.match(wdRegex);
      const dosageMatch = line.match(dosageRegex) ?? adjText.match(dosageRegex);

      const refDate = harvestDateIso ?? new Date().toISOString().slice(0, 10);
      const parsedExplicitIso = normalizeDateToIso(explicitDate?.[1]);
      const hasRelativeDays = Boolean(daysAgoNumStr && harvestDateIso && harvestDateVerified);
      const applicationDateVerified = Boolean(parsedExplicitIso || hasRelativeDays);
      const isoDate =
        parsedExplicitIso ??
        (hasRelativeDays && harvestDateIso ? addDaysIso(harvestDateIso, -Number(daysAgoNumStr)) : refDate);

      const parsedWd = Number(wdMatch?.[1] ?? wdMatch?.[2] ?? wdMatch?.[3]);
      const withdrawalDaysVerified = parsedWd > 0;
      const wdDays = withdrawalDaysVerified ? parsedWd : drug.defaultWithdrawalDays;

      const dosagePart = (dosageMatch?.[1] ?? "").trim().toLowerCase();
      const relPart = !applicationDateVerified && daysAgoNumStr ? `:rel-${daysAgoNumStr}` : "";
      const dedupeKey = `${drug.name}::${applicationDateVerified ? isoDate : `UNVERIFIED${relPart}`}${dosagePart ? `::${dosagePart}` : ""}`;
      const prev = found.get(dedupeKey);
      const pickWdDays =
        prev?.withdrawalDaysVerified && withdrawalDaysVerified
          ? Math.max(prev.withdrawalDays ?? wdDays, wdDays)
          : withdrawalDaysVerified
            ? wdDays
            : prev?.withdrawalDaysVerified
              ? (prev.withdrawalDays ?? wdDays)
              : wdDays;
      found.set(dedupeKey, {
        name: drug.name,
        applicationDate: isoDate,
        applicationDateVerified,
        relativeDaysBeforeHarvest: daysAgoNumStr ? Number(daysAgoNumStr) : prev?.relativeDaysBeforeHarvest,
        dosage: dosageMatch?.[1] ?? prev?.dosage,
        withdrawalDays: pickWdDays,
        withdrawalDaysVerified: withdrawalDaysVerified || Boolean(prev?.withdrawalDaysVerified),
        sourceFile,
        pageCitation: `${sourceFile} · Input Ledger`,
      });
    }
  }

  return Array.from(found.values());
}
