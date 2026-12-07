import React from "react";
import Link from "next/link";
import type { AuditRunResult } from "@/types/audit";

const BADGE_TONE = {
  sage: "bg-sage-soft text-on-sage-soft",
  ochre: "bg-ochre-soft text-on-ochre-soft",
  crimson: "bg-crimson-soft text-on-crimson-soft",
} as const;

/** Saved compliance report table displaying lot metadata, eligibility, PDF export, and archive recovery. */
export function HistoryLedgerTable({
  reports,
  onDownloadPdf,
  onRestore,
  onArchive,
}: {
  reports: AuditRunResult[];
  onDownloadPdf: (report: AuditRunResult) => void;
  onRestore: (id: string) => void;
  onArchive: (id: string) => void;
}) {
  return (
    <section aria-label="Saved compliance reports">
      <div className="bg-surface-elevated border border-outline rounded overflow-x-auto w-full">
        <table className="w-full text-left border-collapse min-w-[780px]">
          <thead>
            <tr className="border-b border-outline bg-surface-subtle">
              <th
                scope="col"
                className="px-gutter-md py-3 font-label text-label-sm text-on-surface-variant uppercase"
              >
                Lot ID
              </th>
              <th
                scope="col"
                className="px-gutter-md py-3 font-label text-label-sm text-on-surface-variant uppercase"
              >
                CAA Farm ID
              </th>
              <th
                scope="col"
                className="px-gutter-md py-3 font-label text-label-sm text-on-surface-variant uppercase"
              >
                Date / Time
              </th>
              <th
                scope="col"
                className="px-gutter-md py-3 font-label text-label-sm text-on-surface-variant uppercase"
              >
                Eligible Countries
              </th>
              <th
                scope="col"
                className="px-gutter-md py-3 font-label text-label-sm text-on-surface-variant uppercase"
              >
                Verdict
              </th>
              <th
                scope="col"
                className="px-gutter-md py-3 font-label text-label-sm text-on-surface-variant uppercase text-right"
              >
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-outline">
            {reports.length === 0 ? (
              <tr>
                <td
                  colSpan={6}
                  className="px-gutter-md py-8 text-center font-body text-body-sm text-on-surface-variant"
                >
                  No saved compliance audits match the current filter.
                </td>
              </tr>
            ) : (
              reports.map((r) => {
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
                          BADGE_TONE[r.tone]
                        }`}
                      >
                        {r.verdictStatus}
                      </span>
                    </td>
                    <td className="px-gutter-md py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-gutter-sm">
                        <Link
                          href={`/audit?reportId=${encodeURIComponent(r.id)}`}
                          className="font-label text-label-sm text-on-surface hover:underline rounded"
                        >
                          View Report
                        </Link>
                        <span className="text-outline" aria-hidden="true">
                          |
                        </span>
                        <button
                          type="button"
                          onClick={() => onDownloadPdf(r)}
                          className="font-label text-label-sm text-on-terracotta-soft hover:underline cursor-pointer rounded"
                        >
                          PDF
                        </button>
                        <span className="text-outline" aria-hidden="true">
                          |
                        </span>
                        {isArchived ? (
                          <button
                            type="button"
                            onClick={() => onRestore(r.id)}
                            className="font-label text-label-sm text-on-sage-soft hover:underline cursor-pointer rounded"
                          >
                            Restore
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onArchive(r.id)}
                            className="font-label text-label-sm text-on-crimson-soft hover:underline cursor-pointer rounded"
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
  );
}
