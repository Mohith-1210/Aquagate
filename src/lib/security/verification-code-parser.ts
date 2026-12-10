/**
 * @module security/verification-code-parser
 * Shared browser/server helpers to wrap, extract, and normalize delimited AquaGate certificate codes.
 */

export const CERT_MARKER_BEGIN = "-----BEGIN AQUAGATE VERIFICATION CODE-----";
export const CERT_MARKER_END = "-----END AQUAGATE VERIFICATION CODE-----";

/** Wraps an encoded verification code into fixed-width (76-char) lines for clean monospace PDF layout. */
export function wrapVerificationCode(code: string, width = 76): string {
  const clean = code.replace(/\s+/g, "");
  const lines: string[] = [];
  for (let i = 0; i < clean.length; i += width) {
    lines.push(clean.slice(i, i + width));
  }
  return lines.join("\n");
}

/**
 * Extracts and de-wraps the verification code between BEGIN/END markers (or parses a direct raw
 * `payload.signature` token pasted by an inspector), tolerating arbitrary PDF line breaks/whitespace.
 */
export function extractVerificationCodeFromText(rawText: string): string | null {
  if (!rawText || typeof rawText !== "string") return null;
  const beginIdx = rawText.indexOf(CERT_MARKER_BEGIN);
  if (beginIdx !== -1) {
    const afterBegin = beginIdx + CERT_MARKER_BEGIN.length;
    const endIdx = rawText.indexOf(CERT_MARKER_END, afterBegin);
    const slice = endIdx !== -1 ? rawText.slice(afterBegin, endIdx) : rawText.slice(afterBegin);
    const collapsed = slice
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /^[A-Za-z0-9_.-]+$/.test(line))
      .join("");
    return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(collapsed) ? collapsed : null;
  }

  const trimmed = rawText.replace(/\s+/g, "");
  return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(trimmed) ? trimmed : null;
}
