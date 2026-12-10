/**
 * Context-aware occurrence scanner and scorer for `PageTextIndex`.
 * Enforces numeric/ID token boundaries and row/label proximity checks without dynamic `RegExp`.
 */

import type { PageTextIndex, TextOccurrence } from "./pdf-evidence-locator";

const DEFAULT_MAX_OCCURRENCES = 3;
const UNIT_SUFFIXES = ["ug/kg", "mg/kg", "ppb", "ppm", "days", "d", "%"] as const;

/** Options controlling occurrence scanning and boundary checks. */
export interface FindOccurrencesOptions {
  kind?: "numeric" | "id" | "text" | "auto";
  maxOccurrences?: number;
  /** Optional filter evaluated per hit so `maxOccurrences` caps validated hits rather than raw noise. */
  accept?: (occ: TextOccurrence) => boolean;
}

/** Semantic context used by `scoreOccurrence` to reject wrong-row matches and rank labeled hits. */
export interface OccurrenceScoreContext {
  kind: "residue" | "treatment" | "id" | "date" | "generic";
  contextLabel?: string;
  contextAliases?: ReadonlyArray<string>;
  excludeTerms?: ReadonlyArray<string>;
}

const ZERO_WIDTH_AND_BIDI_RX = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;
const MICRO_SIGN_RX = /[\u00B5\u03BC]/g;

/** Normalizes text using NFKC decomposition, stripping zero-width/bidi controls, folding micro signs, and lowercasing. */
export function normalizeMatchText(s: string): string {
  return s.normalize("NFKC").replace(ZERO_WIDTH_AND_BIDI_RX, "").replace(MICRO_SIGN_RX, "u").toLowerCase();
}

function isSimpleNumberToken(raw: string): boolean {
  const s = raw.startsWith("+") || raw.startsWith("-") ? raw.slice(1) : raw;
  const parts = s.includes(".") ? s.split(".") : s.includes(",") ? s.split(",") : [s];
  if (parts.length > 2) return false;
  return parts.every((p) => p.length > 0 && /^\d+$/.test(p));
}

function classifyNeedleKind(
  normNeedle: string,
  explicit?: FindOccurrencesOptions["kind"]
): "numeric" | "id" | "text" {
  if (explicit && explicit !== "auto") return explicit;
  let core = normNeedle;
  for (const unit of UNIT_SUFFIXES) {
    if (core.endsWith(unit)) {
      core = core.slice(0, core.length - unit.length).trimEnd();
      break;
    }
  }
  if (isSimpleNumberToken(core)) return "numeric";
  const hasIdShape =
    !/\s/.test(normNeedle) &&
    /[a-z]/.test(normNeedle) &&
    /\d/.test(normNeedle) &&
    /^[a-z0-9-]+$/.test(normNeedle);
  return hasIdShape ? "id" : "text";
}

function passesNumericBoundary(params: {
  prev: string;
  prev2: string;
  next: string;
  next2: string;
  startsDigit: boolean;
}): boolean {
  const { prev, prev2, next, next2, startsDigit } = params;
  if (/[0-9]/.test(prev) || /[0-9]/.test(next)) return false;
  if (startsDigit && (prev === "." || prev === "-")) return false;
  if ((prev === "." || prev === ",") && /[0-9]/.test(prev2)) return false;
  return !((next === "." || next === ",") && /[0-9]/.test(next2));
}

function passesTokenBoundary(
  text: string,
  start: number,
  end: number,
  kind: "numeric" | "id" | "text"
): boolean {
  const prev = start > 0 ? text.charAt(start - 1) : "";
  const next = end < text.length ? text.charAt(end) : "";
  if (kind === "numeric") {
    return passesNumericBoundary({
      prev,
      prev2: start > 1 ? text.charAt(start - 2) : "",
      next,
      next2: end + 1 < text.length ? text.charAt(end + 1) : "",
      startsDigit: /[0-9]/.test(text.charAt(start)),
    });
  }
  if (kind === "id") {
    return !/[a-z0-9-]/i.test(prev) && !/[a-z0-9-]/i.test(next);
  }
  const startsWord = /[a-z0-9]/.test(text.charAt(start));
  const endsWord = /[a-z0-9]/.test(text.charAt(end - 1));
  if (startsWord && /[a-z0-9]/.test(prev)) return false;
  return !(endsWord && /[a-z0-9]/.test(next));
}

function collectMatchedItemSpans(
  index: PageTextIndex,
  normStart: number,
  normEnd: number
): Array<{ itemIndex: number; startChar: number; endChar: number }> {
  const spans: Array<{ itemIndex: number; startChar: number; endChar: number }> = [];
  for (let pos = normStart; pos < normEnd; pos += 1) {
    const entry = index.charMap.at(pos);
    if (!entry || entry.itemIndex < 0) continue;
    const prev = spans.at(-1);
    if (prev && prev.itemIndex === entry.itemIndex) {
      prev.endChar = Math.max(prev.endChar, entry.charEndOffset);
    } else {
      spans.push({ itemIndex: entry.itemIndex, startChar: entry.charOffset, endChar: entry.charEndOffset });
    }
  }
  return spans;
}

function buildLineContextStrings(
  index: PageTextIndex,
  anchorItemIdx: number,
  normStart: number
): {
  readingOrder: number;
  lineY: number;
  lineHeight: number;
  sameLineText: string;
  precedingSameLineText: string;
  prevLineText: string;
} {
  const anchor = index.itemMetaByIndex.get(anchorItemIdx);
  if (!anchor) {
    return {
      readingOrder: 0,
      lineY: 0,
      lineHeight: 10,
      sameLineText: "",
      precedingSameLineText: "",
      prevLineText: "",
    };
  }
  const lineTol = anchor.lineHeight * 0.6;
  const sameLine = index.itemsMeta
    .filter((it) => Math.abs(it.perpCoord - anchor.perpCoord) <= lineTol)
    .sort((a, b) => a.alongCoord - b.alongCoord);

  const sameLineText = sameLine.map((it) => it.normStr).join(" ");
  const precedingItems = sameLine
    .filter((it) => it.order < anchor.order || it.alongCoord < anchor.alongCoord - 1)
    .map((it) => it.normStr)
    .join(" ");
  const anchorPrefixLen = Math.max(0, normStart - anchor.normStartIdx);
  const anchorPrefix = index.normText.slice(anchor.normStartIdx, anchor.normStartIdx + anchorPrefixLen);
  const precedingSameLineText = [precedingItems, anchorPrefix].filter(Boolean).join(" ").trim();

  const earlierRows = index.itemsMeta.filter(
    (it) =>
      it.order < anchor.order &&
      Math.abs(it.perpCoord - anchor.perpCoord) > lineTol &&
      Math.abs(it.perpCoord - anchor.perpCoord) <= anchor.lineHeight * 2.8
  );
  const closestRow = earlierRows.sort(
    (a, b) => Math.abs(a.perpCoord - anchor.perpCoord) - Math.abs(b.perpCoord - anchor.perpCoord)
  )[0];
  const prevLineText = closestRow
    ? index.itemsMeta
        .filter((it) => Math.abs(it.perpCoord - closestRow.perpCoord) <= closestRow.lineHeight * 0.6)
        .sort((a, b) => a.alongCoord - b.alongCoord)
        .map((it) => it.normStr)
        .join(" ")
    : "";

  return {
    readingOrder: anchor.order,
    lineY: anchor.perpCoord,
    lineHeight: anchor.lineHeight,
    sameLineText,
    precedingSameLineText,
    prevLineText,
  };
}

function buildAcceptedOccurrence(params: {
  index: PageTextIndex;
  pos: number;
  end: number;
  normNeedle: string;
  accept?: (occ: TextOccurrence) => boolean;
}): TextOccurrence | null {
  const { index, pos, end, normNeedle, accept } = params;
  const normStart = index.collapsedToNormIdx.at(pos) ?? 0;
  const lastNormIdx = index.collapsedToNormIdx.at(end - 1) ?? normStart;
  const itemSpans = collectMatchedItemSpans(index, normStart, lastNormIdx + 1);
  const firstItemIdx = itemSpans[0]?.itemIndex;
  if (firstItemIdx === undefined) return null;

  const occ: TextOccurrence = {
    matchedText: index.collapsedText.slice(pos, end),
    needle: normNeedle,
    itemSpans,
    ...buildLineContextStrings(index, firstItemIdx, normStart),
  };
  return accept && !accept(occ) ? null : occ;
}

/**
 * Scans `index` manually (without building dynamic `RegExp` patterns) for `needle`,
 * ignoring whitespace differences and enforcing numeric/ID token boundaries.
 */
export function findOccurrences(
  index: PageTextIndex,
  needle: string,
  options?: FindOccurrencesOptions
): TextOccurrence[] {
  const normNeedle = normalizeMatchText(needle).replace(/\s+/g, " ").trim();
  if (!normNeedle || !index.collapsedText) return [];
  const kind = classifyNeedleKind(normNeedle, options?.kind);
  const maxHits = options?.maxOccurrences ?? DEFAULT_MAX_OCCURRENCES;
  const results: TextOccurrence[] = [];

  let cursor = 0;
  while (cursor <= index.collapsedText.length - normNeedle.length && results.length < maxHits) {
    const pos = index.collapsedText.indexOf(normNeedle, cursor);
    if (pos === -1) break;
    cursor = pos + 1;
    const end = pos + normNeedle.length;
    if (!passesTokenBoundary(index.collapsedText, pos, end, kind)) continue;

    const occ = buildAcceptedOccurrence({
      index,
      pos,
      end,
      normNeedle,
      accept: options?.accept,
    });
    if (occ) results.push(occ);
  }
  return results;
}

function containsWholePhrase(haystack: string, phrase: string): boolean {
  if (!haystack || !phrase) return false;
  let pos = 0;
  while (pos <= haystack.length - phrase.length) {
    const idx = haystack.indexOf(phrase, pos);
    if (idx === -1) return false;
    pos = idx + 1;
    const prev = idx > 0 ? haystack.charAt(idx - 1) : "";
    const next = idx + phrase.length < haystack.length ? haystack.charAt(idx + phrase.length) : "";
    if (!/[a-z0-9]/i.test(prev) && !/[a-z0-9]/i.test(next)) return true;
  }
  return false;
}

function hasLocalExclusionPrefix(precedingSameLineText: string, exclude: ReadonlyArray<string>): boolean {
  if (exclude.length === 0) return false;
  const tail = precedingSameLineText.slice(-28);
  return exclude.some((term) => containsWholePhrase(tail, term));
}

/**
 * Scores a candidate occurrence by same-line analyte/treatment co-occurrence or
 * preceding field label, returning `null` when required row context fails.
 */
export function scoreOccurrence(occurrence: TextOccurrence, context: OccurrenceScoreContext): number | null {
  const exclude = (context.excludeTerms ?? []).map((t) => normalizeMatchText(t).trim()).filter(Boolean);
  if (hasLocalExclusionPrefix(occurrence.precedingSameLineText, exclude)) {
    return null;
  }

  const labels = [context.contextLabel, ...(context.contextAliases ?? [])]
    .filter((v): v is string => Boolean(v?.trim()))
    .map((v) => normalizeMatchText(v).trim());
  const tieBreak = occurrence.readingOrder * 0.001;

  if (context.kind === "residue" || context.kind === "treatment") {
    if (labels.length > 0 && !labels.some((label) => containsWholePhrase(occurrence.sameLineText, label))) {
      return null;
    }
    return 100 - tieBreak;
  }

  if (context.kind === "id" || context.kind === "date") {
    if (labels.some((label) => containsWholePhrase(occurrence.precedingSameLineText, label)))
      return 100 - tieBreak;
    if (labels.some((label) => containsWholePhrase(occurrence.sameLineText, label))) return 80 - tieBreak;
    if (labels.some((label) => containsWholePhrase(occurrence.prevLineText, label))) return 60 - tieBreak;
    return 10 - tieBreak;
  }

  if (labels.some((label) => containsWholePhrase(occurrence.sameLineText, label))) return 50 - tieBreak;
  if (labels.some((label) => containsWholePhrase(occurrence.prevLineText, label))) return 25 - tieBreak;
  return 10 - tieBreak;
}
