import { StoredAuditRecordSchema } from "@/lib/security/schemas";
import type { AuditRunResult } from "@/types/audit";

const STORAGE_KEY = "aquagate_audit_history_v1";
const GUIDE_DISMISSED_KEY = "aquagate_docs_guide_dismissed_v1";
const GREETING_IDX_KEY = "aquagate_greeting_idx_v1";

function normalizeRecord(raw: AuditRunResult): AuditRunResult {
  const nowIso = new Date().toISOString();
  return {
    ...raw,
    created_at: raw.created_at || nowIso,
    updated_at: raw.updated_at || raw.created_at || nowIso,
    created_by: raw.created_by || "quality-manager",
    updated_by: raw.updated_by || "quality-manager",
    deleted_at: raw.deleted_at ?? null,
  };
}

function readAllRaw(): AuditRunResult[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const validated: AuditRunResult[] = [];
    for (const item of parsed) {
      const check = StoredAuditRecordSchema.safeParse(item);
      if (check.success) {
        validated.push(normalizeRecord(check.data as unknown as AuditRunResult));
      }
    }
    return validated;
  } catch {
    return [];
  }
}

function writeAllRaw(records: AuditRunResult[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Storage quota fallback ignored
  }
}

export function loadAuditHistory(options?: { includeArchived?: boolean }): AuditRunResult[] {
  const all = readAllRaw();
  if (options?.includeArchived) {
    return all;
  }
  return all.filter((r) => r.deleted_at === null);
}

export function saveAuditRunToHistory(run: AuditRunResult): AuditRunResult[] {
  const existing = readAllRaw();
  const normalized = normalizeRecord(run);
  const deduped = existing.filter((item) => item.id !== normalized.id);
  const next = [normalized, ...deduped];
  writeAllRaw(next);
  return next.filter((r) => r.deleted_at === null);
}

export function getAuditRunById(id: string): AuditRunResult | undefined {
  return readAllRaw().find((item) => item.id === id);
}

/**
 * Soft-delete a single audit record (sets deleted_at timestamp; never hard-deletes).
 */
export function softDeleteAuditRun(id: string): AuditRunResult[] {
  const nowIso = new Date().toISOString();
  const next = readAllRaw().map((item) =>
    item.id === id ? { ...item, deleted_at: nowIso, updated_at: nowIso, updated_by: "quality-manager" } : item
  );
  writeAllRaw(next);
  return next;
}

/**
 * Restore a soft-deleted audit record (clears deleted_at timestamp).
 */
export function restoreAuditRun(id: string): AuditRunResult[] {
  const nowIso = new Date().toISOString();
  const next = readAllRaw().map((item) =>
    item.id === id ? { ...item, deleted_at: null, updated_at: nowIso, updated_by: "quality-manager" } : item
  );
  writeAllRaw(next);
  return next;
}

/**
 * Soft-delete all active audit records without destroying archived audit trails.
 */
export function softDeleteAllAuditHistory(): AuditRunResult[] {
  const nowIso = new Date().toISOString();
  const next = readAllRaw().map((item) =>
    item.deleted_at === null
      ? { ...item, deleted_at: nowIso, updated_at: nowIso, updated_by: "quality-manager" }
      : item
  );
  writeAllRaw(next);
  return next;
}

/**
 * DPDP Act Right to Erasure: permanently purges all local browser storage for AquaGate.
 */
export function eraseAllLocalData(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.removeItem(GUIDE_DISMISSED_KEY);
    window.sessionStorage.removeItem(GREETING_IDX_KEY);
  } catch {
    // Ignore storage errors
  }
}

function csvSafeCell(value: string | number | null | undefined): string {
  const raw = String(value ?? "");
  // Neutralize spreadsheet formula injection (=, +, -, @)
  const neutralized = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function downloadBackupJson(records: AuditRunResult[]): void {
  if (typeof window === "undefined") return;
  const payload = {
    exportedAt: new Date().toISOString(),
    application: "AquaGate",
    recordCount: records.length,
    records,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `aquagate_backup_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadBackupCsv(records: AuditRunResult[]): void {
  if (typeof window === "undefined") return;
  const headers = [
    "id",
    "lotId",
    "farmId",
    "verdictStatus",
    "countriesSummary",
    "preventedLossInrCr",
    "timestamp",
    "created_at",
    "updated_at",
    "created_by",
    "updated_by",
    "deleted_at",
    "files",
  ];
  const rows = records.map((r) =>
    [
      r.id,
      r.lotId,
      r.farmId,
      r.verdictStatus,
      r.countriesSummary,
      r.preventedLossInrCr,
      r.timestamp,
      r.created_at,
      r.updated_at,
      r.created_by,
      r.updated_by,
      r.deleted_at ?? "",
      r.files.join("; "),
    ]
      .map(csvSafeCell)
      .join(",")
  );
  const csv = [headers.join(","), ...rows].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `aquagate_backup_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
