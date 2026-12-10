/**
 * @module extraction/analyte-specs
 * Canonical veterinary analyte keys and regex label matchers shared by deterministic lab parsers.
 */

/** Canonical lower-snake-case analyte identifiers normalized across lab reports and regulatory bans. */
export type CanonicalAnalyteKey =
  | "chloramphenicol"
  | "thiamphenicol"
  | "nitrofurans"
  | "aoz"
  | "amoz"
  | "ahd"
  | "sem"
  | "dnsh"
  | "malachite_green"
  | "crystal_violet"
  | "brilliant_green"
  | "oxytetracycline"
  | "enrofloxacin"
  | "ciprofloxacin"
  | "sarafloxacin"
  | "norfloxacin"
  | "ofloxacin"
  | "oxolinic_acid"
  | "flumequine"
  | "nitroimidazoles"
  | "colistin"
  | "vancomycin"
  | "teicoplanin"
  | "diethylstilbestrol"
  | "clenbuterol"
  | "ractopamine"
  | "sulfonamides";

/** Ordered list of every supported regulated aquaculture analyte key. */
export const ALL_CANONICAL_ANALYTES: ReadonlyArray<CanonicalAnalyteKey> = [
  "chloramphenicol",
  "thiamphenicol",
  "nitrofurans",
  "aoz",
  "amoz",
  "ahd",
  "sem",
  "dnsh",
  "malachite_green",
  "crystal_violet",
  "brilliant_green",
  "oxytetracycline",
  "enrofloxacin",
  "ciprofloxacin",
  "sarafloxacin",
  "norfloxacin",
  "ofloxacin",
  "oxolinic_acid",
  "flumequine",
  "nitroimidazoles",
  "colistin",
  "vancomycin",
  "teicoplanin",
  "diethylstilbestrol",
  "clenbuterol",
  "ractopamine",
  "sulfonamides",
];

/** Pattern matchers mapping printed lab certificate drug rows to canonical analyte keys. */
export const ANALYTE_SPECS: ReadonlyArray<{
  key: CanonicalAnalyteKey;
  label: string;
  pattern: RegExp;
}> = [
  { key: "chloramphenicol", label: "Chloramphenicol", pattern: /\bchloramphenicol\b/gi },
  { key: "thiamphenicol", label: "Thiamphenicol", pattern: /\bthiamphenicol\b/gi },
  {
    key: "aoz",
    label: "Nitrofuran Metabolite (AOZ)",
    pattern: /\b(?:nitrofuran\s+metabolite\s*[—–\-:]?\s*aoz|aoz|3-amino-2-oxazolidinone)\b/gi,
  },
  {
    key: "amoz",
    label: "Nitrofuran Metabolite (AMOZ)",
    pattern: /\b(?:nitrofuran\s+metabolite\s*[—–\-:]?\s*amoz|amoz)\b/gi,
  },
  {
    key: "ahd",
    label: "Nitrofuran Metabolite (AHD)",
    pattern: /\b(?:nitrofuran\s+metabolite\s*[—–\-:]?\s*ahd|ahd)\b/gi,
  },
  {
    key: "sem",
    label: "Nitrofuran Metabolite (SEM)",
    pattern: /\b(?:nitrofuran\s+metabolite\s*[—–\-:]?\s*sem|sem)\b/gi,
  },
  { key: "dnsh", label: "Nifursol Metabolite (DNSH)", pattern: /\b(?:dnsh|nifursol)\b/gi },
  {
    key: "nitrofurans",
    label: "Nitrofurans",
    pattern:
      /\b(?:nitrofurans?\s+metabolites?|nitrofurans?|furazolidone|furaltadone|nitrofurantoin|nitrofurazone)\b/gi,
  },
  {
    key: "malachite_green",
    label: "Malachite Green / LMG",
    pattern: /\b(?:leuco\s*malachite\s*green|malachite\s*green\s*\/\s*lmg|malachite\s*green|lmg)\b/gi,
  },
  {
    key: "crystal_violet",
    label: "Crystal Violet / LCV",
    pattern: /\b(?:crystal\s+violet|leucocrystal\s+violet|gentian\s+violet)\b/gi,
  },
  { key: "brilliant_green", label: "Brilliant Green", pattern: /\bbrilliant\s+green\b/gi },
  { key: "oxytetracycline", label: "Oxytetracycline", pattern: /\boxytetracycline\b/gi },
  { key: "enrofloxacin", label: "Enrofloxacin", pattern: /\benrofloxacin\b/gi },
  { key: "ciprofloxacin", label: "Ciprofloxacin", pattern: /\bciprofloxacin\b/gi },
  { key: "sarafloxacin", label: "Sarafloxacin", pattern: /\bsarafloxacin\b/gi },
  { key: "norfloxacin", label: "Norfloxacin", pattern: /\bnorfloxacin\b/gi },
  { key: "ofloxacin", label: "Ofloxacin", pattern: /\bofloxacin\b/gi },
  { key: "oxolinic_acid", label: "Oxolinic Acid", pattern: /\boxolinic\s+acid\b/gi },
  { key: "flumequine", label: "Flumequine", pattern: /\bflumequine\b/gi },
  {
    key: "nitroimidazoles",
    label: "Nitroimidazoles",
    pattern: /\b(?:metronidazole|dimetridazole|ronidazole|ipronidazole|nitroimidazoles?)\b/gi,
  },
  { key: "colistin", label: "Colistin", pattern: /\bcolistin\b/gi },
  { key: "vancomycin", label: "Vancomycin", pattern: /\bvancomycin\b/gi },
  { key: "teicoplanin", label: "Teicoplanin", pattern: /\bteicoplanin\b/gi },
  { key: "diethylstilbestrol", label: "Diethylstilbestrol", pattern: /\bdiethylstilbestrol\b/gi },
  { key: "clenbuterol", label: "Clenbuterol", pattern: /\bclenbuterol\b/gi },
  { key: "ractopamine", label: "Ractopamine", pattern: /\bractopamine\b/gi },
  {
    key: "sulfonamides",
    label: "Sulfonamides",
    pattern: /\bsulf(?:adimethoxine|amethoxazole|adiazine|onamides?)\b/gi,
  },
];
