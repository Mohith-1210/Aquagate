"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import {
  downloadBackupCsv,
  downloadBackupJson,
  eraseAllLocalData,
  loadAuditHistory,
  restoreAuditRun,
  softDeleteAllAuditHistory,
  softDeleteAuditRun,
} from "@/lib/history_storage";
import { downloadAuditPdfReport } from "@/lib/report-pdf";
import type { AuditRunResult, AuditVerdictStatus } from "@/types/audit";

type FilterStatus = "all" | AuditVerdictStatus;

const STATUS_FILTERS: { key: FilterStatus; label: string }[] = [
  { key: "all", label: "All" },
  { key: "Export Ready", label: "Export Ready" },
  { key: "Partially Eligible", label: "Partially Eligible" },
  { key: "Blocked", label: "Blocked" },
];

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

  const activeCount = useMemo(
    () => allReports.filter((r) => r.deleted_at === null).length,
    [allReports]
  );
  const archivedCount = useMemo(
    () => allReports.filter((r) => r.deleted_at !== null).length,
    [allReports]
  );

  const visibleReports = useMemo(
    () =>
      showArchived
        ? allReports
        : allReports.filter((r) => r.deleted_at === null),
    [allReports, showArchived]
  );

  const handleSoftDelete = (id: string) => {
    setAllReports(softDeleteAuditRun(id));
  };

  const handleRestore = (id: string) => {
    setAllReports(restoreAuditRun(id));
  };

  const handleArchiveAll = () => {
    setAllReports(softDeleteAllAuditHistory());
  };

  const handleEraseAllLocalData = () => {
    eraseAllLocalData();
    setAllReports([]);
    setShowArchived(false);
    setActiveStatus("all");
    setSearchTerm("");
    setConfirmEraseOpen(false);
  };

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

  const badgeTone = {
    sage: "bg-sage-soft text-on-sage-soft",
    ochre: "bg-ochre-soft text-on-ochre-soft",
    crimson: "bg-crimson-soft text-on-crimson-soft",
  };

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
                Pre-harvest lot verification dossiers stored locally in your browser with soft-delete recovery and JSON/CSV backup export.
              </p>
            </div>

            {allReports.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadBackupJson(allReports)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface-elevated border border-outline text-on-surface hover:border-outline-strong font-label text-label-sm transition-colors cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                    download
                  </span>
                  <span>Export Backup (JSON)</span>
                </button>
                <button
                  type="button"
                  onClick={() => downloadBackupCsv(allReports)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface-elevated border border-outline text-on-surface hover:border-outline-strong font-label text-label-sm transition-colors cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                    table_view
                  </span>
                  <span>Export Backup (CSV)</span>
                </button>
                {activeCount > 0 && (
                  <button
                    type="button"
                    onClick={handleArchiveAll}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface-elevated border border-outline text-on-surface-variant hover:text-on-ochre-soft hover:border-ochre font-label text-label-sm transition-colors cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                      archive
                    </span>
                    <span>Archive All</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setConfirmEraseOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface-elevated border border-outline text-on-surface-variant hover:text-on-crimson-soft hover:border-crimson font-label text-label-sm transition-colors cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                    delete_forever
                  </span>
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
                DPDP Erasure Notice: This permanently deletes all active and archived audit records stored in this browser. Download a JSON/CSV backup first if needed.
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
              <label className="relative flex items-center w-full max-w-md">
                <span
                  className="material-symbols-outlined text-[18px] text-on-surface-variant absolute left-3.5 pointer-events-none"
                  aria-hidden="true"
                >
                  search
                </span>
                <input
                  id="history-search"
                  type="search"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search by Lot ID or CAA Farm ID..."
                  className="w-full pl-10 pr-4 py-2 rounded-full bg-surface-elevated border border-outline text-on-surface font-body text-body-md placeholder:text-on-surface-variant focus:border-terracotta focus:ring-1 focus:ring-terracotta focus:outline-none"
                />
              </label>

              <div className="flex flex-wrap items-center gap-gutter-sm">
                <div className="flex flex-wrap items-center gap-gutter-sm" role="group" aria-label="Filter by verdict">
                  {STATUS_FILTERS.map((f) => {
                    const active = activeStatus === f.key;
                    return (
                      <button
                        key={f.key}
                        type="button"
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
                    {showArchived ? `Showing Archived (${archivedCount})` : `Show Archived (${archivedCount})`}
                  </button>
                )}
              </div>
            </div>
          )}
        </header>

        {visibleReports.length === 0 ? (
          /* Refined Empty State when 0 visible audits exist */
          <section
            aria-label="Empty audit archive"
            className="bg-surface-elevated border border-outline rounded-xl p-10 sm:p-14 flex flex-col items-center justify-center text-center gap-gutter-md"
          >
            <div className="w-12 h-12 rounded-full bg-surface border border-outline flex items-center justify-center text-terracotta">
              <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                inventory_2
              </span>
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
          /* Minimalist Hairline-Bordered History Table */
          <section aria-label="Saved compliance reports">
            <div className="bg-surface-elevated border border-outline rounded overflow-x-auto w-full">
              <table className="w-full text-left border-collapse min-w-[780px]">
                <thead>
                  <tr className="border-b border-outline bg-surface-subtle">
                    <th scope="col" className="px-gutter-md py-3 font-label text-label-sm text-on-surface-variant uppercase">
                      Lot ID
                    </th>
                    <th scope="col" className="px-gutter-md py-3 font-label text-label-sm text-on-surface-variant uppercase">
                      CAA Farm ID
                    </th>
                    <th scope="col" className="px-gutter-md py-3 font-label text-label-sm text-on-surface-variant uppercase">
                      Date / Time
                    </th>
                    <th scope="col" className="px-gutter-md py-3 font-label text-label-sm text-on-surface-variant uppercase">
                      Eligible Countries
                    </th>
                    <th scope="col" className="px-gutter-md py-3 font-label text-label-sm text-on-surface-variant uppercase">
                      Verdict
                    </th>
                    <th scope="col" className="px-gutter-md py-3 font-label text-label-sm text-on-surface-variant uppercase text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline">
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-gutter-md py-8 text-center font-body text-body-sm text-on-surface-variant">
                        No saved compliance audits match the current filter.
                      </td>
                    </tr>
                  ) : (
                    filtered.map((r) => {
                      const isArchived = r.deleted_at !== null;
                      return (
                        <tr
                          key={r.id}
                          className={`hover:bg-surface transition-colors duration-state-change ease-out ${
                            isArchived ? "opacity-65" : ""
                          }`}
                        >
                          <td className="px-gutter-md py-3.5 font-mono text-mono-md text-on-surface-elevated tabular-nums">
                            <div>{r.lotId}</div>
                            <span className="font-mono text-[10px] text-on-surface-variant">
                              {r.id.slice(0, 8)}…{isArchived ? " · Archived" : ""}
                            </span>
                          </td>
                          <td className="px-gutter-md py-3.5 font-mono text-mono-md text-on-surface-variant tabular-nums">
                            {r.farmId}
                          </td>
                          <td className="px-gutter-md py-3.5 font-mono text-mono-sm text-on-surface-variant tabular-nums">
                            {r.timestamp}
                          </td>
                          <td className="px-gutter-md py-3.5 font-body text-body-sm text-on-surface">
                            {r.countriesSummary}
                          </td>
                          <td className="px-gutter-md py-3.5">
                            <span
                              className={`inline-flex items-center px-2.5 py-0.5 rounded-full font-label text-label-sm ${
                                badgeTone[r.tone]
                              }`}
                            >
                              {r.verdictStatus}
                            </span>
                          </td>
                          <td className="px-gutter-md py-3.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-gutter-sm">
                              <Link
                                href={`/audit?reportId=${encodeURIComponent(r.id)}`}
                                className="font-label text-label-sm text-on-surface hover:underline"
                              >
                                View Report
                              </Link>
                              <span className="text-outline" aria-hidden="true">|</span>
                              <button
                                type="button"
                                onClick={() => {
                                  void downloadAuditPdfReport(r);
                                }}
                                className="font-label text-label-sm text-on-terracotta-soft hover:underline cursor-pointer"
                              >
                                PDF
                              </button>
                              <span className="text-outline" aria-hidden="true">|</span>
                              {isArchived ? (
                                <button
                                  type="button"
                                  onClick={() => handleRestore(r.id)}
                                  className="font-label text-label-sm text-on-sage-soft hover:underline cursor-pointer"
                                >
                                  Restore
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleSoftDelete(r.id)}
                                  className="font-label text-label-sm text-on-surface-variant hover:text-crimson hover:underline cursor-pointer"
                                >
                                  Archive
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </AppShell>
  );
}
