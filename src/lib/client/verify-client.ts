/**
 * @module client/verify-client
 * Browser-only PDF verification code extraction (`pdfjs-dist`) and `SubtleCrypto` source-document SHA-256 matching.
 */
import { MANDATORY_DOCS } from "@/lib/extraction/doc-taxonomy";
import { extractVerificationCodeFromText } from "@/lib/security/verification-code-parser";

export interface SourceDocumentCheckRow {
  slotNum: string;
  slotLabel: string;
  fileName: string | null;
  expectedSha256: string;
  actualSha256: string | null;
  status: "MATCH" | "DIFFERENT" | "MISSING";
}

function resolveSlotIndexByFilename(fileName: string): number | null {
  const name = fileName.toLowerCase();
  if (/^0?1[\s_-]|caa|farm_id/.test(name)) return 0;
  if (/^0?2[\s_-]|hatchery|seed/.test(name)) return 1;
  if (/^0?3[\s_-]|input|medicine|log/.test(name)) return 2;
  if (/^0?4[\s_-]|mpeda|epht|lab/.test(name)) return 3;
  if (/^0?5[\s_-]|harvest|slip|batch/.test(name)) return 4;
  return null;
}

/** Computes a lowercase hexadecimal SHA-256 digest of a browser `File` strictly in memory. */
export async function computeBrowserFileSha256Hex(file: File): Promise<string> {
  const bytes = await file.arrayBuffer();
  const digest = await window.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Reads an uploaded AquaGate Compliance Certificate PDF on-device using dynamic `pdfjs-dist`
 * and extracts the verification code between BEGIN/END markers (with Keywords metadata fallback).
 */
export async function extractVerificationCodeFromPdfFile(file: File): Promise<string | null> {
  const pdfjsLib = await import("pdfjs-dist");
  pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const bytes = await file.arrayBuffer();
  const task = pdfjsLib.getDocument({ data: new Uint8Array(bytes) });

  try {
    const doc = await task.promise;
    const chunks: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent({ includeMarkedContent: false });
      const pageText = (tc.items as Array<{ str?: unknown }>)
        .map((item) => (typeof item.str === "string" ? item.str : ""))
        .join("\n");
      chunks.push(pageText);
    }
    const fromBody = extractVerificationCodeFromText(chunks.join("\n"));
    if (fromBody) return fromBody;

    const meta = await doc.getMetadata().catch(() => null);
    const info = meta?.info as Record<string, unknown> | undefined;
    const keywords = typeof info?.Keywords === "string" ? info.Keywords : "";
    return extractVerificationCodeFromText(keywords);
  } finally {
    await task.destroy().catch(() => {});
  }
}

function buildSlotCheckRow(
  spec: (typeof MANDATORY_DOCS)[number],
  expectedSha256: string,
  matchedHit: { fileName: string; sha256: string } | undefined,
  diffHit: { fileName: string; sha256: string } | undefined
): SourceDocumentCheckRow {
  if (matchedHit) {
    return {
      slotNum: spec.num,
      slotLabel: spec.shortLabel,
      fileName: matchedHit.fileName,
      expectedSha256,
      actualSha256: matchedHit.sha256,
      status: "MATCH",
    };
  }
  if (diffHit) {
    return {
      slotNum: spec.num,
      slotLabel: spec.shortLabel,
      fileName: diffHit.fileName,
      expectedSha256,
      actualSha256: diffHit.sha256,
      status: "DIFFERENT",
    };
  }
  return {
    slotNum: spec.num,
    slotLabel: spec.shortLabel,
    fileName: null,
    expectedSha256,
    actualSha256: null,
    status: "MISSING",
  };
}

/** Matches dropped original source files cleanly against the 5 signed slot SHA-256 digests without uploading files. */
export async function matchSourceDocumentsAgainstHashes(
  files: File[],
  signedHashes: ReadonlyArray<string>
): Promise<SourceDocumentCheckRow[]> {
  const computed = await Promise.all(
    files.map(async (file) => ({ file, sha256: await computeBrowserFileSha256Hex(file) }))
  );
  const matchedBySlot = new Map<number, { fileName: string; sha256: string }>();
  const unmatched: Array<{ file: File; sha256: string }> = [];

  for (const item of computed) {
    const exactSlot = signedHashes.findIndex(
      (expected, idx) => expected === item.sha256 && !matchedBySlot.has(idx)
    );
    if (exactSlot !== -1) matchedBySlot.set(exactSlot, { fileName: item.file.name, sha256: item.sha256 });
    else unmatched.push(item);
  }

  const mismatchedBySlot = new Map<number, { fileName: string; sha256: string }>();
  for (const item of unmatched) {
    const inferred = resolveSlotIndexByFilename(item.file.name);
    const useInferred = inferred !== null && !matchedBySlot.has(inferred) && !mismatchedBySlot.has(inferred);
    const targetSlot = useInferred
      ? inferred
      : MANDATORY_DOCS.findIndex((_, idx) => !matchedBySlot.has(idx) && !mismatchedBySlot.has(idx));
    if (targetSlot !== -1) {
      mismatchedBySlot.set(targetSlot, { fileName: item.file.name, sha256: item.sha256 });
    }
  }

  return MANDATORY_DOCS.map((spec, idx) =>
    buildSlotCheckRow(spec, signedHashes.at(idx) ?? "", matchedBySlot.get(idx), mismatchedBySlot.get(idx))
  );
}
