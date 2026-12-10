/**
 * @module security/pdf-guards
 * Best-effort binary PDF security checks (encryption, embedded JS/actions, EOF truncation)
 * and duplicate-file SHA-256 detection across dossier upload slots.
 */
import { createHash } from "node:crypto";
import type { MandatoryDocKey } from "@/types/audit";

/** Maximum uncompressed extracted text budget (2 MB) per document. */
export const MAX_EXTRACTED_TEXT_BYTES = 2 * 1024 * 1024;
/** Maximum page count allowed per uploaded PDF document. */
export const MAX_PDF_PAGES = 50;
/** Hard timeout (ms) enforced per document during Tier-1 PDF text extraction. */
export const PDF_EXTRACTION_TIMEOUT_MS = 10_000;

/** Active/embedded PDF action tokens scanned on raw PDF bytes (note: compressed object streams may evade raw scan). */
const ACTIVE_PDF_ACTION_RX = /\/(?:JavaScript|JS|Launch|EmbeddedFile|RichMedia)\b/i;
/** Standard PDF security dictionary entry marking password/AES/RC4 encrypted documents. */
const PDF_ENCRYPT_RX = /\/Encrypt\b/;
/** Standard PDF trailer EOF marker checked within the file tail window. */
const PDF_EOF_RX = /%%EOF\b/;

/** Best-effort raw byte check blocking encrypted, truncated, or script-bearing PDFs cleanly with HTTP 422. */
export function inspectPdfBinarySecurity(
  safeFileName: string,
  buffer: Buffer
): { ok: true } | { ok: false; status: 422; error: string } {
  const isPdfHeader = buffer.subarray(0, 5).toString("utf8") === "%PDF-";
  if (!isPdfHeader) return { ok: true };

  const latin1 = buffer.toString("latin1");
  if (PDF_ENCRYPT_RX.test(latin1)) {
    return {
      ok: false,
      status: 422,
      error: `PDF "${safeFileName}" is encrypted or password-protected. Export an unencrypted PDF before auditing.`,
    };
  }
  if (ACTIVE_PDF_ACTION_RX.test(latin1)) {
    return {
      ok: false,
      status: 422,
      error: `PDF "${safeFileName}" contains disallowed embedded scripts or actions (/JavaScript, /Launch, /EmbeddedFile, /RichMedia).`,
    };
  }
  const tailWindow = buffer.subarray(Math.max(0, buffer.length - 4096)).toString("latin1");
  if (!PDF_EOF_RX.test(tailWindow)) {
    return {
      ok: false,
      status: 422,
      error: `PDF "${safeFileName}" appears truncated or corrupted (missing %%EOF trailer).`,
    };
  }
  return { ok: true };
}

const SLOT_SHORT_NAMES: Readonly<Record<MandatoryDocKey, string>> = {
  caa_farm_id: "Doc 01 (CAA Farm ID)",
  hatchery_cert: "Doc 02 (Hatchery Seed Cert)",
  input_log: "Doc 03 (Farm Input Log)",
  mpeda_epht: "Doc 04 (MPEDA e-PHT Report)",
  harvest_slip: "Doc 05 (Harvest Batch Slip)",
};

/** Rejects identical byte payloads submitted across two distinct dossier slots via SHA-256 comparison. */
export function findDuplicateUploadedFileError(
  entries: ReadonlyArray<{ docType: MandatoryDocKey; buffer: Buffer }>
): string | null {
  const seen = new Map<string, string>();
  for (const entry of entries) {
    const sha = createHash("sha256").update(entry.buffer).digest("hex");
    const slotLabel = SLOT_SHORT_NAMES[entry.docType];
    const priorLabel = seen.get(sha);
    if (priorLabel) {
      return `${priorLabel} and ${slotLabel} are identical (duplicate SHA-256 checksum). Upload 5 distinct pre-harvest records.`;
    }
    seen.set(sha, slotLabel);
  }
  return null;
}
