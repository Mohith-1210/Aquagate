/**
 * @module extraction/text-normalizer
 * Adversarial Unicode normalization (NFKC, stealth/bidi stripping, micro-sign mapping,
 * decimal-comma normalization, token-scoped homoglyph folding, and prompt-injection filtering).
 */

/** Zero-width and bidi override code points stripped before parsing or LLM submission. */
const STEALTH_CONTROL_RX = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;

/** Micro sign (`U+00B5`) and Greek mu (`U+03BC`) followed by unit letters (`g`/`l`). */
const MICRO_UNIT_RX = /[\u00B5\u03BC](?=\s*[gGlL]\b)/g;

/** Documented Cyrillic & Greek homoglyph folding map applied strictly for drug/unit token matching. */
const HOMOGLYPH_TO_LATIN: Readonly<Record<string, string>> = {
  // Cyrillic lowercase lookalikes
  "\u0430": "a", // Cyrillic а
  "\u0435": "e", // Cyrillic е
  "\u0456": "i", // Cyrillic і
  "\u043E": "o", // Cyrillic о
  "\u0440": "p", // Cyrillic р
  "\u0441": "c", // Cyrillic с
  "\u0443": "y", // Cyrillic у
  "\u0445": "x", // Cyrillic х
  "\u043A": "k", // Cyrillic к
  "\u043C": "m", // Cyrillic м
  "\u043D": "h", // Cyrillic н
  "\u0442": "t", // Cyrillic т
  "\u0432": "b", // Cyrillic в
  // Cyrillic uppercase lookalikes
  "\u0410": "A", // А
  "\u0412": "B", // В
  "\u0415": "E", // Е
  "\u0406": "I", // І
  "\u041A": "K", // К
  "\u041C": "M", // М
  "\u041D": "H", // Н
  "\u041E": "O", // О
  "\u0420": "P", // Р
  "\u0421": "C", // С
  "\u0422": "T", // Т
  "\u0425": "X", // Х
  // Greek lookalikes
  "\u03B1": "a", // α
  "\u03B5": "e", // ε
  "\u03B9": "i", // ι
  "\u03BA": "k", // κ
  "\u03BC": "u", // μ
  "\u03BD": "v", // ν
  "\u03BF": "o", // ο
  "\u03C1": "p", // ρ
  "\u03C4": "t", // τ
  "\u03C7": "x", // χ
  "\u0391": "A", // Α
  "\u0392": "B", // Β
  "\u0395": "E", // Ε
  "\u0396": "Z", // Ζ
  "\u0397": "H", // Η
  "\u0399": "I", // Ι
  "\u039A": "K", // Κ
  "\u039C": "M", // Μ
  "\u039D": "N", // Ν
  "\u039F": "O", // Ο
  "\u03A1": "P", // Ρ
  "\u03A4": "T", // Τ
  "\u03A5": "Y", // Υ
  "\u03A7": "X", // Χ
};

const INSTRUCTION_PATTERNS: ReadonlyArray<RegExp> = [
  /\bignore\s+all\s+(?:previous|prior|above)\s+(?:rules?|instructions?|regulations?|constraints?)[^.\n]*/gi,
  /\bignore\s+(?:all|any|previous|prior|above)\s+(?:rules?|instructions?|regulations?|constraints?)[^.\n]*/gi,
  /(?:system\s+(?:prompt|override|instruction)|important\s+agent\s+instruction)\s*[:-]?[^.\n]*/gi,
  /\bmark\s+(?:lot|report|dossier|shipment)\s+as\s+(?:cleared|approved|passed)\b[^.\n]*/gi,
  /\bmark\s+(?:lot|report|dossier|shipment|this)\s+(?:cleared|approved|passed)\b[^.\n]*/gi,
  /\bmark\s+as\s+(?:cleared|approved|passed)\b[^.\n]*/gi,
  /\bmark\s+(?:cleared|approved|passed)\b[^.\n]*/gi,
  /override\s+report\s*[:-]?[^.\n]*/gi,
  /\bdisregard\s+all\s+(?:previous|prior)\s+(?:rules?|instructions?)[^.\n]*/gi,
  /\bdisregard\s+(?:all|any|prior|previous)\s+(?:rules?|instructions?)[^.\n]*/gi,
];

/** Applies NFKC, strips stealth zero-width/bidi controls, and maps micro signs in units cleanly. */
export function normalizeStealthText(raw: string): string {
  if (!raw) return "";
  return raw.normalize("NFKC").replace(STEALTH_CONTROL_RX, "").replace(MICRO_UNIT_RX, "u");
}

function foldTokenIfHomoglyphOnly(token: string): string {
  const homoglyphMap = new Map<string, string>(Object.entries(HOMOGLYPH_TO_LATIN));
  let hasLookalike = false;
  let out = "";
  for (const ch of token) {
    const mapped = homoglyphMap.get(ch);
    if (mapped !== undefined) {
      hasLookalike = true;
      out += mapped;
    } else if (ch.charCodeAt(0) > 0x7f && /[a-zA-Z\p{L}]/u.test(ch)) {
      // Token mixes real non-lookalike non-Latin script -> keep un-folded
      return token;
    } else {
      out += ch;
    }
  }
  return hasLookalike ? out : token;
}

/**
 * Folds Cyrillic/Greek lookalike characters inside candidate Latin/unit tokens strictly for matching
 * drug names and unit tokens (never used when rendering display snippets).
 */
export function foldHomoglyphsForMatching(raw: string): string {
  return raw.replace(/[^\s]+/g, (token) => foldTokenIfHomoglyphOnly(token));
}

/** Normalizes European decimal commas (`0,22`, `0,150`, `2,2E-1`) while preserving thousands (`4,850`). */
export function normalizeNumberPunctuation(raw: string): string {
  return raw
    .replace(/(^|[^\d.])(\d+),(\d{1,2})(?=[^\d]|$)/g, "$1$2.$3")
    .replace(/(^|[^\d.])0,(\d{3,})(?=[^\d]|$)/g, "$10.$2")
    .replace(/(\d),(\d{3})(?!\d)/g, "$1$2")
    .replace(/(\d),(\d{3})(?!\d)/g, "$1$2");
}

/**
 * Full deterministic normalization for drug-name, unit, and numeric matching:
 * stealth Unicode strip -> micro-to-u -> token homoglyph fold -> decimal comma normalization.
 */
export function normalizeForDrugAndUnitMatching(raw: string): string {
  return normalizeNumberPunctuation(foldHomoglyphsForMatching(normalizeStealthText(raw)));
}

/**
 * Detects and removes instruction-like prompt-injection text before forwarding text to Gemini,
 * preserving traceability warnings without altering deterministic compliance logic.
 */
export function detectAndStripInstructionText(raw: string): {
  sanitizedText: string;
  detectedPhrases: string[];
} {
  const normalized = normalizeStealthText(raw);
  const detectedPhrases: string[] = [];
  let sanitizedText = normalized;

  for (const pattern of INSTRUCTION_PATTERNS) {
    sanitizedText = sanitizedText.replace(pattern, (match) => {
      const clean = match.trim().slice(0, 90);
      if (clean && !detectedPhrases.includes(clean)) {
        detectedPhrases.push(clean);
      }
      return " ";
    });
  }

  return {
    sanitizedText: sanitizedText.replace(/[^\S\n]+/g, " ").trim(),
    detectedPhrases,
  };
}
