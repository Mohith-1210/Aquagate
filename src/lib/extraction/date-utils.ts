const MONTH_MAP = new Map<string, string>([
  ["jan", "01"],
  ["feb", "02"],
  ["mar", "03"],
  ["apr", "04"],
  ["may", "05"],
  ["jun", "06"],
  ["jul", "07"],
  ["aug", "08"],
  ["sep", "09"],
  ["oct", "10"],
  ["nov", "11"],
  ["dec", "12"],
]);

/**
 * Joins broken 4-digit years across wrapped table cells (e.g. `24-Nov-202\n6` -> `24-Nov-2026`)
 * and normalizes micro-sign / whitespace variants before regex extraction.
 */
export function normalizeExtractedText(rawText: string): {
  flatText: string;
  lineText: string;
} {
  const repaired = (rawText || "")
    .replace(/\u00B5|\u03BC/g, "µ")
    .replace(/(\d{1,2}-[A-Za-z]{3}-202)\s*\r?\n\s*(\d)/g, "$1$2")
    .replace(/(\b202)\s*\r?\n\s*(\d[-/]\d{1,2}[-/]\d{1,2}\b)/g, "$1$2");

  const flatText = repaired
    .replace(/\r?\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return { flatText, lineText: repaired };
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 2000 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

/** Safe ISO date normalizer returning `YYYY-MM-DD` only for valid calendar dates. */
export function normalizeDateToIso(raw: string | undefined | null): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();

  const iso = trimmed.match(/(?<!\d)(20\d{2})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/);
  if (iso && iso[1] && iso[2] && iso[3]) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    return isValidCalendarDate(y, m, d)
      ? `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`
      : undefined;
  }

  const dmy = trimmed.match(/(?<!\d)(\d{1,2})[-/](\d{1,2})[-/](20\d{2})(?!\d)/);
  if (dmy && dmy[1] && dmy[2] && dmy[3]) {
    const d = Number(dmy[1]);
    const m = Number(dmy[2]);
    const y = Number(dmy[3]);
    return isValidCalendarDate(y, m, d)
      ? `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`
      : undefined;
  }

  const textMonth = trimmed.match(/(?<!\d)(\d{1,2})[\s,-]+([A-Za-z]{3,9})[\s,-]+(20\d{2})(?!\d)/);
  if (textMonth && textMonth[1] && textMonth[2] && textMonth[3]) {
    const mon = MONTH_MAP.get(textMonth[2].slice(0, 3).toLowerCase());
    if (mon) {
      const d = Number(textMonth[1]);
      const m = Number(mon);
      const y = Number(textMonth[3]);
      return isValidCalendarDate(y, m, d)
        ? `${textMonth[3]}-${mon}-${textMonth[1].padStart(2, "0")}`
        : undefined;
    }
  }

  return undefined;
}

/** Adds `days` calendar days to an ISO `YYYY-MM-DD` date string. */
export function addDaysIso(isoDate: string, days: number): string {
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    const fallback = new Date();
    fallback.setUTCDate(fallback.getUTCDate() + days);
    return fallback.toISOString().slice(0, 10);
  }
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

/** Returns calendar day delta (`laterIso - earlierIso`). */
export function diffCalendarDays(laterIso: string, earlierIso: string): number {
  const a = new Date(`${laterIso}T00:00:00Z`);
  const b = new Date(`${earlierIso}T00:00:00Z`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0;
  return Math.round((a.getTime() - b.getTime()) / (1000 * 60 * 60 * 24));
}
