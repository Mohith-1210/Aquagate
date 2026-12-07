"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AppIcon } from "@/components/AppIcon";
import { AppShell } from "@/components/AppShell";
import { HistoryLedgerTable } from "@/components/history/HistoryLedgerTable";
import {
  downloadBackupCsv,
  downloadBackupJson,
  eraseAllLocalData,
  loadAuditHistory,
  restoreAuditRun,
  softDeleteAllAuditHistory,
  softDeleteAuditRun,
} from "@/lib/client/history-storage";
import { downloadAuditPdfReport } from "@/lib/report/report-pdf";
import type { AuditRunResult, AuditVerdictStatus } from "@/types/audit";

type FilterStatus = "all" | AuditVerdictStatus;

const STATUS_FILTERS: { key: FilterStatus; label: string }[] = [
  { key: "all", label: "All" },
  { key: "Export Ready", label: "Export Ready" },
  { key: "Partially Eligible", label: "Partially Eligible" },
  { key: "Blocked", label: "Blocked" },
];

/** Local browser compliance audit history ledger supporting soft-delete archival, search, and backup exports. */
export default function HistoryPage() {
  const [allReports, setAllReports] = useState<AuditRunResult[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [activeStatus, setActiveStatus] = useState<FilterStatus>("all");
  const [searchTerm, setSearchTerm] = useState("");
  const [confirmEraseOpen, setConfirmEraseOpen] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setAllReports(loadAuditHistory({ includeArchived: true }));
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const activeCount = useMemo(() => allReports.filter((r) => r.deleted_at === null).length, [allReports]);
  const archivedCount = useMemo(() => allReports.filter((r) => r.deleted_at !== null).length, [allReports]);

  const visibleReports = useMemo(
    () => (showArchived ? allReports : allReports.filter((r) => r.deleted_at === null)),
    [allReports, showArchived]
  );

  const handleSoftDelete = useCallback((id: string) => {
    setAllReports(softDeleteAuditRun(id));
  }, []);

  const handleRestore = useCallback((id: string) => {
    setAllReports(restoreAuditRun(id));
  }, []);

  const handleArchiveAll = useCallback(() => {
    setAllReports(softDeleteAllAuditHistory());
  }, []);

  const handleEraseAllLocalData = useCallback(() => {
    eraseAllLocalData();
    setAllReports([]);
    setShowArchived(false);
    setActiveStatus("all");
    setSearchTerm("");
    setConfirmEraseOpen(false);
  }, []);

  const handleDownloadPdf = useCallback((report: AuditRunResult) => {
    void downloadAuditPdfReport(report);
  }, []);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return visibleReports.filter((r) => {
      const matchesStatus = activeStatus === "all" || r.verdictStatus === activeStatus;
      const matchesQuery =
        !q ||
        r.lotId.toLowerCase().includes(q) ||
        r.farmId.toLowerCase().includes(q) ||
        r.countriesSummary.toLowerCase().includes(q);
      return matchesStatus && matchesQuery;
    });
  }, [visibleReports, activeStatus, searchTerm]);

  return (
    <AppShell activeNav="history">
      <div className="max-w-6xl w-full mx-auto p-6 sm:p-gutter-xl flex flex-col gap-gutter-lg">
        <header className="border-b border-outline pb-gutter-md flex flex-col gap-gutter-md">
          <div className="flex flex-wrap items-start justify-between gap-gutter-sm">
            <div>
              <h1 className="font-headline text-[28px] leading-[34px] sm:text-headline-lg text-on-surface">
                Audit History · Saved Compliance Reports
              </h1>
              <p className="font-body text-body-sm text-on-surface-variant mt-1">
                Pre-harvest lot verification dossiers stored locally in your browser with soft-delete recovery
                and JSON/CSV backup export.
              </p>
            </div>

            {allReports.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadBackupJson(allReports)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface-elevated border border-outline text-on-surface hover:border-outline-strong font-label text-label-sm transition-colors cursor-pointer"
                >
                  <AppIcon name="download" className="w-[15px] h-[15px]" />
                  <span>Export Backup (JSON)</span>
                </button>
                <button
                  type="button"
                  onClick={() => downloadBackupCsv(allReports)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface-elevated border border-outline text-on-surface hover:border-outline-strong font-label text-label-sm transition-colors cursor-pointer"
                >
                  <AppIcon name="table_view" className="w-[15px] h-[15px]" />
                  <span>Export Backup (CSV)</span>
                </button>
                {activeCount > 0 && (
                  <button
                    type="button"
                    onClick={handleArchiveAll}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface-elevated border border-outline text-on-surface-variant hover:text-on-ochre-soft hover:border-ochre font-label text-label-sm transition-colors cursor-pointer"
                  >
                    <AppIcon name="archive" className="w-[15px] h-[15px]" />
                    <span>Archive All</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setConfirmEraseOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface-elevated border border-outline text-on-surface-variant hover:text-on-crimson-soft hover:border-crimson font-label text-label-sm transition-colors cursor-pointer"
                >
                  <AppIcon name="delete_forever" className="w-[15px] h-[15px]" />
                  <span>Erase All Local Data</span>
                </button>
              </div>
            )}
          </div>

          {confirmEraseOpen && (
            <div
              role="alert"
              className="rounded-lg border border-crimson bg-crimson-soft/75 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
            >
              <p className="font-body text-body-sm text-on-crimson-soft">
                DPDP Erasure Notice: This permanently deletes all active and archived audit records stored in
                this browser. Download a JSON/CSV backup first if needed.
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmEraseOpen(false)}
                  className="px-3 py-1 rounded-full bg-surface-elevated border border-outline text-on-surface font-label text-label-sm cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleEraseAllLocalData}
                  className="px-3.5 py-1 rounded-full bg-crimson text-on-crimson font-label text-label-sm cursor-pointer"
                >
                  Confirm Permanent Erasure
                </button>
              </div>
            </div>
          )}

          {allReports.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-gutter-md">
              <label htmlFor="history-search" className="relative flex items-center w-full max-w-md">
                <span className="sr-only">Search audit history by Lot ID or CAA Farm ID</span>
                <AppIcon
                  name="search"
                  className="w-[18px] h-[18px] text-on-surface-variant absolute left-3.5 pointer-events-none"
                />
                <input
                  id="history-search"
                  type="search"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search by Lot ID or CAA Farm ID..."
                  className="w-full pl-10 pr-4 py-2 rounded-full bg-surface-elevated border border-outline text-on-surface font-body text-body-md placeholder:text-on-surface-variant focus:border-terracotta focus:ring-1 focus:ring-terracotta"
                />
              </label>

              <div className="flex flex-wrap items-center gap-gutter-sm">
                <div
                  className="flex flex-wrap items-center gap-gutter-sm"
                  role="group"
                  aria-label="Filter by verdict"
                >
                  {STATUS_FILTERS.map((f) => {
                    const active = activeStatus === f.key;
                    return (
                      <button
                        key={f.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setActiveStatus(f.key)}
                        className={
                          active
                            ? "px-3.5 py-1.5 rounded-full bg-espresso text-on-espresso font-label text-label-sm cursor-pointer"
                            : "px-3.5 py-1.5 rounded-full bg-surface-elevated border border-outline text-on-surface hover:border-outline-strong font-label text-label-sm cursor-pointer"
                        }
                      >
                        {f.label}
                      </button>
                    );
                  })}
                </div>

                {archivedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowArchived((v) => !v)}
                    aria-pressed={showArchived}
                    className={
                      showArchived
                        ? "px-3.5 py-1.5 rounded-full bg-ochre-soft border border-ochre text-on-ochre-soft font-label text-label-sm cursor-pointer"
                        : "px-3.5 py-1.5 rounded-full bg-surface-elevated border border-outline text-on-surface-variant hover:text-on-surface font-label text-label-sm cursor-pointer"
                    }
                  >
                    {showArchived
                      ? `Showing Archived (${archivedCount})`
                      : `Show Archived (${archivedCount})`}
                  </button>
                )}
              </div>
            </div>
          )}
        </header>

        {visibleReports.length === 0 ? (
          <section
            aria-label="Empty audit archive"
            className="bg-surface-elevated border border-outline rounded-xl p-10 sm:p-14 flex flex-col items-center justify-center text-center gap-gutter-md"
          >
            <div className="w-12 h-12 rounded-full bg-surface border border-outline flex items-center justify-center text-on-terracotta-soft">
              <AppIcon name="inventory_2" className="w-6 h-6" />
            </div>
            <div className="flex flex-col gap-1 max-w-md">
              <h2 className="font-headline text-headline-md text-on-surface">
                {archivedCount > 0 ? "All audit records are archived" : "No audits archived yet"}
              </h2>
              <p className="font-body text-body-sm text-on-surface-variant">
                {archivedCount > 0
                  ? `You have ${archivedCount} soft-deleted audit(s). Toggle "Show Archived" above to inspect or restore them.`
                  : "Run your first pre-harvest audit with 5 verified pond documents to save a PDF report here."}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3">
              {archivedCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowArchived(true)}
                  className="px-5 py-2.5 rounded-full bg-surface border border-outline hover:border-outline-strong text-on-surface font-label text-label-lg cursor-pointer"
                >
                  Show Archived ({archivedCount})
                </button>
              )}
              <Link
                href="/audit?reset=1"
                className="inline-flex items-center justify-center gap-gutter-sm px-6 py-2.5 rounded-full bg-espresso text-on-espresso hover:bg-espresso-hover transition-colors duration-state-change ease-out font-label text-label-lg"
              >
                <span>+ Start New Audit</span>
              </Link>
            </div>
          </section>
        ) : (
          <HistoryLedgerTable
            reports={filtered}
            onDownloadPdf={handleDownloadPdf}
            onRestore={handleRestore}
            onArchive={handleSoftDelete}
          />
        )}
      </div>
    </AppShell>
  );
}
