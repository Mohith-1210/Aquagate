/** @module client — Browser-only upload batching, folder intake helpers, and validated localStorage history persistence. */
import type { UploadedDocumentItem } from "@/lib/client/directory-upload";
import { MAX_CLIENT_DOSSIER_BYTES, downscaleCameraImageIfNeeded } from "@/lib/client/image-downscale";
import { assignOptimalOneToOneSlots } from "@/lib/extraction/doc-taxonomy";
import {
  ClassifyApiResponseSchema,
  IncompleteDossierResponseSchema,
  StoredAuditRecordSchema,
} from "@/lib/security/schemas";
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
    const rawJson: unknown = await res.json();
    const parsed = ClassifyApiResponseSchema.safeParse(rawJson);
    if (!parsed.success || !res.ok || !parsed.data.results) {
      const errorMsg = parsed.success ? parsed.data.error : undefined;
      throw new Error(errorMsg || "Document classification failed");
    }
    batchResults.push(...parsed.data.results);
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

/** Discriminated response union returned by `submitDossierAuditRequest`. */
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
  const rawPayload: unknown = await res.json();
  const incompleteParsed = IncompleteDossierResponseSchema.safeParse(rawPayload);
  if (incompleteParsed.success) {
    return { kind: "incomplete", incomplete: incompleteParsed.data };
  }

  const recordParsed = StoredAuditRecordSchema.safeParse(rawPayload);
  if (!res.ok || !recordParsed.success) {
    const errMsg =
      typeof rawPayload === "object" &&
      rawPayload !== null &&
      "error" in rawPayload &&
      typeof rawPayload.error === "string"
        ? rawPayload.error
        : undefined;
    throw new Error(errMsg || "Audit failed");
  }
  const nowIso = new Date().toISOString();
  const d = recordParsed.data;
  const result: AuditRunResult = {
    ...d,
    created_at: d.created_at || nowIso,
    updated_at: d.updated_at || nowIso,
    created_by: d.created_by || "quality-manager",
    updated_by: d.updated_by || "quality-manager",
    deleted_at: d.deleted_at ?? null,
  };
  return { kind: "complete", result };
}
