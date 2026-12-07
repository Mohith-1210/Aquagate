/** Shared single-source registry of India CAA prohibited antimicrobial & pharmacologically active classes. */

export interface CaaBannedInputSpec {
  key: string;
  name: string;
  rx: RegExp;
  defaultWithdrawalDays: number;
}

/**
 * Complete India CAA (S.O. 1158(E), S.O. 1981(E) & S.O. 4338(E) — 75 Prohibited Substances)
 * input-log and drug-alias matchers covering all 7 statutory classes referenced in regulatory-rules.json.
 */
export const CAA_BANNED_INPUT_SPECS: ReadonlyArray<CaaBannedInputSpec> = [
  {
    key: "chloramphenicol",
    name: "Chloramphenicol",
    rx: /\bchloramphenicol\b|\bchloram-?vet\b|\bthiamphenicol\b/i,
    defaultWithdrawalDays: 999,
  },
  {
    key: "aoz",
    name: "Nitrofurans",
    rx: /\bfurazolidone\b|\bfuraltadone\b|\bnitrofurantoin\b|\bnitrofurazone\b|\bnitrofurans?\b|\bnifursol\b|\bdnsh\b|\baoz\b|\bamoz\b|\bahd\b|\bsem\b/i,
    defaultWithdrawalDays: 999,
  },
  {
    key: "malachite_green",
    name: "Malachite Green / Triphenylmethane Dye",
    rx: /\bmalachite\s+green\b|\bleuco\s*malachite\s+green\b|\bcrystal\s+violet\b|\bleucocrystal\s+violet\b|\bgentian\s+violet\b|\bbrilliant\s+green\b/i,
    defaultWithdrawalDays: 999,
  },
  {
    key: "enrofloxacin",
    name: "Fluoroquinolones",
    rx: /\benrofloxacin\b|\bciprofloxacin\b|\bsarafloxacin\b|\bnorfloxacin\b|\bofloxacin\b|\boxolinic\s+acid\b|\bflumequine\b/i,
    defaultWithdrawalDays: 999,
  },
  {
    key: "nitroimidazoles",
    name: "Nitroimidazoles",
    rx: /\bmetronidazole\b|\bdimetridazole\b|\bronidazole\b|\bipronidazole\b|\bnitroimidazoles?\b/i,
    defaultWithdrawalDays: 999,
  },
  {
    key: "colistin",
    name: "Critically Important Antimicrobial (Colistin / Glycopeptide)",
    rx: /\bcolistin\b|\bvancomycin\b|\bteicoplanin\b|\bmeropenem\b|\bimipenem\b|\bertapenem\b|\bcarbapenems?\b/i,
    defaultWithdrawalDays: 999,
  },
  {
    key: "hormones_beta_agonists",
    name: "Banned Hormone / Beta-Agonist (DES / Clenbuterol / Ractopamine)",
    rx: /\bdiethylstilbestrol\b|\bclenbuterol\b|\bsalbutamol\b|\bractopamine\b|\bmethyltestosterone\b|17-alpha-methyltestosterone/i,
    defaultWithdrawalDays: 999,
  },
];

/** Canonical analyte keys prohibited under India CAA zero-tolerance rules when > 0 in Doc 04. */
export const CAA_BANNED_ANALYTE_KEYS: ReadonlySet<string> = new Set([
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
  "enrofloxacin",
  "ciprofloxacin",
  "sarafloxacin",
  "norfloxacin",
  "ofloxacin",
  "oxolinic_acid",
  "flumequine",
  "furazolidone",
  "furaltadone",
  "nitrofurantoin",
  "nitrofurazone",
  "nifursol",
  "nitroimidazoles",
  "colistin",
  "vancomycin",
  "teicoplanin",
  "carbapenems",
  "diethylstilbestrol",
  "clenbuterol",
  "salbutamol",
  "ractopamine",
  "methyltestosterone",
]);

/** Fast substring guard used by safe-harvest timeline filtering to separate permitted treatments from CAA bans. */
export const CAA_BANNED_NAME_RX =
  /\b(?:chloramphenicol|thiamphenicol|nitrofuran|furazolidone|furaltadone|nitrofurantoin|nitrofurazone|nifursol|dnsh|malachite|crystal\s+violet|gentian\s+violet|brilliant\s+green|enrofloxacin|ciprofloxacin|sarafloxacin|norfloxacin|ofloxacin|oxolinic\s+acid|flumequine|metronidazole|dimetridazole|ronidazole|ipronidazole|nitroimidazole|colistin|vancomycin|teicoplanin|carbapenem|diethylstilbestrol|clenbuterol|salbutamol|ractopamine|methyltestosterone)\b/i;
