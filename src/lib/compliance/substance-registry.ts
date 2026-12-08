import rules from "@/data/regulatory-rules.json";

function lookupBannedLimit(
  entries: ReadonlyArray<{ key: string; limitUgKg: number }>,
  key: string,
  fallback: number
): number {
  return entries.find((item) => item.key === key)?.limitUgKg ?? fallback;
}

/** Shared MPEDA / SHAPHARI certificate validity and sampling-lead constants from `regulatory-rules.json`. */
export const REGULATORY_TIMING = {
  ephtMaxValidityDays: rules.mpedaShaphari.ePhtMaxValidityDays,
  shaphariLeadDays: rules.mpedaShaphari.preHarvestMinLeadDays,
} as const;

/** Statutory permitted-antimicrobial withdrawal periods (days) from `regulatory-rules.json`. */
export const WITHDRAWAL_DAYS = {
  oxytetracycline: rules.withdrawalPeriodsDays.oxytetracycline ?? 14,
  florfenicol: rules.withdrawalPeriodsDays.florfenicol ?? 12,
  sulfadimethoxine: rules.withdrawalPeriodsDays.sulfadimethoxine ?? 14,
} as const;

/** Commission Reg. (EU) 2019/1871 Reference Points for Action (µg/kg) from `regulatory-rules.json`. */
export const EU_RPA_UG_KG = {
  chloramphenicol: lookupBannedLimit(rules.markets.EU.bannedSubstances, "chloramphenicol", 0.15),
  nitrofurans: lookupBannedLimit(rules.markets.EU.bannedSubstances, "aoz", 0.5),
  malachiteGreen: lookupBannedLimit(rules.markets.EU.bannedSubstances, "malachite_green", 0.5),
} as const;

/** Per-market Oxytetracycline muscle MRLs (µg/kg) derived from `regulatory-rules.json`. */
export const OTC_LIMITS_UG_KG = {
  USA: rules.markets.USA.mrlsUgKg.oxytetracycline.limit,
  EU: rules.markets.EU.mrlsUgKg.oxytetracycline.limit,
  Japan: rules.markets.Japan.mrlsUgKg.oxytetracycline.limit,
  China: rules.markets.China.mrlsUgKg.oxytetracycline.limit,
  euStrictFloor: rules.markets.EU.mrlsUgKg.oxytetracycline.limit,
} as const;
