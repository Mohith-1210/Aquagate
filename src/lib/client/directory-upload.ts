import type { ClassifiedDocType, MandatoryDocKey } from "@/types/audit";

/** Uploaded pre-harvest dossier file paired with classification state. */
export interface UploadedDocumentItem {
  id: string;
  file: File;
  name: string;
  kind: "pdf" | "image";
  docType: ClassifiedDocType;
  rawSlotCandidate: ClassifiedDocType;
  confidence: "high" | "medium" | "low";
  classificationReason: string;
  classificationMethod: "gemini-2.5-flash" | "content-keyword-fallback";
}

/** Manual slot override dropdown options rendered in checklist rows. */
export const CATEGORY_OVERRIDE_OPTIONS: ReadonlyArray<{ key: MandatoryDocKey; label: string }> = [
  { key: "caa_farm_id", label: "CAA Farm ID" },
  { key: "hatchery_cert", label: "Hatchery Seed" },
  { key: "input_log", label: "Input Log" },
  { key: "mpeda_epht", label: "MPEDA e-PHT" },
  { key: "harvest_slip", label: "Harvest Slip" },
];

/** Ordered 4-agent pipeline stage descriptors displayed in trace accordions. */
export const LIVE_AGENT_STAGES = [
  {
    id: "agent-1",
    agent: "Agent 1 — Multimodal Document Extractor",
    durationLabel: "~3.6s",
  },
  {
    id: "agent-2",
    agent: "Agent 2 — Deterministic MRL & Ban Rule-Checker",
    durationLabel: "~3.2s",
  },
  {
    id: "agent-3",
    agent: "Agent 3 — Cross-Document Integrity & Multi-Market Router",
    durationLabel: "~2.4s",
  },
  {
    id: "agent-4",
    agent: "Agent 4 — Report & Audit Trail Builder",
    durationLabel: "~1.8s",
  },
] as const;

/** Checks whether a file matches supported PDF, PNG, or JPEG audit upload formats. */
export function isSupportedAuditFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  if (lower.startsWith(".") || lower === "thumbs.db") return false;
  return (
    file.type === "application/pdf" ||
    file.type === "image/png" ||
    file.type === "image/jpeg" ||
    file.type === "image/jpg" ||
    /\.(pdf|png|jpe?g)$/i.test(lower)
  );
}

async function readAllDirectoryEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  const entries: FileSystemEntry[] = [];
  while (true) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) break;
    entries.push(...batch);
  }
  return entries;
}

function isFileSystemFileEntry(entry: FileSystemEntry): entry is FileSystemFileEntry {
  return entry.isFile && "file" in entry && typeof entry.file === "function";
}

function isFileSystemDirectoryEntry(entry: FileSystemEntry): entry is FileSystemDirectoryEntry {
  return entry.isDirectory && "createReader" in entry && typeof entry.createReader === "function";
}

async function collectFilesFromEntry(entry: FileSystemEntry): Promise<File[]> {
  if (isFileSystemFileEntry(entry)) {
    const file = await new Promise<File>((resolve, reject) => {
      entry.file(resolve, reject);
    });
    return isSupportedAuditFile(file) ? [file] : [];
  }
  if (isFileSystemDirectoryEntry(entry)) {
    const children = await readAllDirectoryEntries(entry.createReader());
    const nested = await Promise.all(children.map(collectFilesFromEntry));
    return nested.flat();
  }
  return [];
}

/** Recursively extracts supported audit files from drag-and-drop folder or file drops. */
export async function extractFilesFromDataTransfer(dataTransfer: DataTransfer): Promise<File[]> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries = items
    .map((item) => item.webkitGetAsEntry?.())
    .filter((entry): entry is FileSystemEntry => Boolean(entry));

  if (entries.length > 0) {
    const collected = await Promise.all(entries.map(collectFilesFromEntry));
    return collected.flat();
  }
  return Array.from(dataTransfer.files ?? []).filter(isSupportedAuditFile);
}
