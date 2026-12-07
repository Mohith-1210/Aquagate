/** @module client — Browser-only upload batching, folder intake helpers, and validated localStorage history persistence. */
import type { UploadedDocumentItem } from "@/lib/client/directory-upload";
import { MAX_CLIENT_DOSSIER_BYTES, downscaleCameraImageIfNeeded } from "@/lib/client/image-downscale";
import { assignOptimalOneToOneSlots } from "@/lib/extraction/doc-taxonomy";
import type {
  AuditRunResult,
  ClassifyFileResult,
  IncompleteDossierResponse,
  MandatoryDocKey,
} from "@/types/audit";

/** Uploads selected files in batches of 5 to `POST /api/classify`. */
export async function classifyFilesBatches(
  files: File[],
  shouldAbort: () => boolean
): Promise<ClassifyFileResult[] | null> {
  const batchResults: ClassifyFileResult[] = [];
  for (let start = 0; start < files.length; start += 5) {
    const chunk = files.slice(start, start + 5);
    const fd = new FormData();
    for (const file of chunk) {
      fd.append("files", file);
    }
    const res = await fetch("/api/classify", { method: "POST", body: fd });
    if (shouldAbort()) return null;
    const data = (await res.json()) as { results?: ClassifyFileResult[]; error?: string };
    if (!res.ok || !data.results) {
      throw new Error(data.error || "Document classification failed");
    }
    batchResults.push(...data.results);
  }
  return shouldAbort() ? null : batchResults;
}

/** Resolves 1-to-1 slot assignments against already-occupied slots and maps files to UI items. */
export function buildUploadedAdditions(
  files: File[],
  batchResults: ClassifyFileResult[],
  existingDocs: UploadedDocumentItem[]
): UploadedDocumentItem[] {
  const occupied = new Set<MandatoryDocKey>(
    existingDocs.map((d) => d.docType).filter((k): k is MandatoryDocKey => k !== "unrecognized")
  );
  const assignedBatch = assignOptimalOneToOneSlots(batchResults, occupied);
  return files.map((file, idx) => {
    const preSlotDocType = batchResults.at(idx)?.docType ?? "unrecognized";
    const cls = assignedBatch.at(idx) ?? {
      fileName: file.name,
      docType: "unrecognized" as const,
      confidence: "low" as const,
      reason: "Unrecognized document — please upload one of the 5 required pre-harvest records.",
      method: "content-keyword-fallback" as const,
    };
    return {
      id: `doc-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      file,
      name: file.name,
      kind: file.type.startsWith("image/") || /\.(png|jpe?g)$/i.test(file.name) ? "image" : "pdf",
      docType: cls.docType,
      rawSlotCandidate: preSlotDocType,
      confidence: cls.confidence,
      classificationReason: cls.reason,
      classificationMethod: cls.method,
    };
  });
}

export type DossierAuditOutcome =
  | { kind: "incomplete"; incomplete: IncompleteDossierResponse }
  | { kind: "complete"; result: AuditRunResult };

/** Submits the 5-slot pre-harvest FormData bundle to `POST /api/audit`. */
export async function submitDossierAuditRequest(
  docsToSubmit: UploadedDocumentItem[]
): Promise<DossierAuditOutcome> {
  const preparedFiles = await Promise.all(docsToSubmit.map((doc) => downscaleCameraImageIfNeeded(doc.file)));
  const totalBytes = preparedFiles.reduce((acc, f) => acc + f.size, 0);
  if (totalBytes > MAX_CLIENT_DOSSIER_BYTES) {
    throw new Error(
      `Combined dossier upload (${(totalBytes / (1024 * 1024)).toFixed(1)} MB) exceeds the 4.2 MB upload limit. Upload compressed PDFs or clear extra large scans.`
    );
  }

  const fd = new FormData();
  const slotOrder: string[] = [];
  const manifestMap = new Map<string, string>();
  docsToSubmit.forEach((doc, idx) => {
    const uploadFile = preparedFiles.at(idx) ?? doc.file;
    fd.append("files", uploadFile);
    slotOrder.push(doc.docType);
    manifestMap.set(uploadFile.name, doc.docType);
  });
  fd.append("slotOrder", JSON.stringify(slotOrder));
  fd.append("slotManifest", JSON.stringify(Object.fromEntries(manifestMap)));

  const res = await fetch("/api/audit", { method: "POST", body: fd });
  const payload = (await res.json()) as
    AuditRunResult | (IncompleteDossierResponse & { error?: string }) | { error: string };

  if ("incompleteDossier" in payload && payload.incompleteDossier) {
    return { kind: "incomplete", incomplete: payload };
  }
  if (!res.ok || "error" in payload || !("verdictStatus" in payload)) {
    throw new Error(("error" in payload && payload.error) || "Audit failed");
  }
  return { kind: "complete", result: payload };
}
