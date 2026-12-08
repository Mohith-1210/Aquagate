import type { jsPDF as JsPdfDoc } from "jspdf";
import type { AuditRunResult } from "@/types/audit";

/** Warm Coastal Editorial RGB color tuples for jsPDF vector rendering. */
export const PDF_RGB = {
  warmCanvas: [244, 237, 226] as const,
  headerFill: [38, 26, 20] as const,
  surfaceCream: [250, 246, 240] as const,
  surfaceSand: [237, 227, 212] as const,
  borderSand: [217, 203, 184] as const,
  textPrimary: [38, 26, 20] as const,
  textMuted: [107, 87, 75] as const,
  sageText: [26, 71, 59] as const,
  sageBg: [231, 242, 238] as const,
  sageBorder: [46, 111, 94] as const,
  ochreText: [110, 70, 10] as const,
  ochreWarnText: [163, 106, 22] as const,
  ochreAltText: [145, 92, 16] as const,
  ochreBg: [251, 241, 225] as const,
  ochreBorder: [200, 132, 32] as const,
  crimsonText: [122, 32, 23] as const,
  crimsonStrong: [182, 58, 46] as const,
  crimsonBg: [251, 234, 232] as const,
} as const;

/** Badge RGB fill and text pairs keyed by audit verdict tone. */
export const PDF_BADGE_TONES: Record<
  AuditRunResult["tone"],
  { bg: readonly [number, number, number]; fg: readonly [number, number, number] }
> = {
  sage: { bg: PDF_RGB.sageBorder, fg: PDF_RGB.surfaceCream },
  ochre: { bg: PDF_RGB.ochreBorder, fg: PDF_RGB.surfaceCream },
  crimson: { bg: PDF_RGB.crimsonStrong, fg: PDF_RGB.surfaceCream },
};

/** Callout card background, border, and foreground RGB colors keyed by verdict tone. */
export const PDF_CARD_TONES: Record<
  AuditRunResult["tone"],
  {
    bg: readonly [number, number, number];
    border: readonly [number, number, number];
    text: readonly [number, number, number];
  }
> = {
  sage: { bg: PDF_RGB.sageBg, border: PDF_RGB.sageBorder, text: PDF_RGB.sageText },
  ochre: { bg: PDF_RGB.ochreBg, border: PDF_RGB.ochreBorder, text: PDF_RGB.ochreText },
  crimson: { bg: PDF_RGB.crimsonBg, border: PDF_RGB.crimsonStrong, text: PDF_RGB.crimsonText },
};

/**
 * Type-safe wrapper around `jsPDF.splitTextToSize` eliminating unsafe `as string[]` casts.
 */
export function splitPdfLines(doc: JsPdfDoc, sanitizedText: string, maxWidth: number): string[] {
  const split: unknown = doc.splitTextToSize(sanitizedText, maxWidth);
  return Array.isArray(split) ? split.map((line) => String(line)) : [sanitizedText];
}

/** Draws a rounded Warm Coastal surface card using the provided RGB fill and border tuple pair. */
export function drawStyledCardRect(
  doc: JsPdfDoc,
  bounds: { x: number; y: number; w: number; h: number },
  fill: readonly [number, number, number] = PDF_RGB.surfaceCream,
  border: readonly [number, number, number] = PDF_RGB.borderSand
): void {
  doc.setFillColor(fill[0], fill[1], fill[2]);
  doc.setDrawColor(border[0], border[1], border[2]);
  doc.roundedRect(bounds.x, bounds.y, bounds.w, bounds.h, 2, 2, "FD");
}
