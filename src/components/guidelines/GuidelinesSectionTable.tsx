import React from "react";

/** Single row within a jurisdiction guidelines reference table. */
export interface GuidelineRow {
  substance: string;
  limitStatus: string;
  legalSource: string;
}

/** Accessible tabular breakdown for prohibited substances, MRLs, validity windows, and port enforcement. */
export function GuidelinesSectionTable({
  id,
  title,
  tag,
  tagClass,
  statusClass,
  rows,
  emptyLabel,
}: {
  id: string;
  title: string;
  tag: string;
  tagClass: string;
  statusClass: string;
  rows: GuidelineRow[];
  emptyLabel: string;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-4 border-b border-outline-strong pb-1.5">
        <h2 id={id} className="font-headline text-headline-md text-on-surface">
          {title}
        </h2>
        <span className={`font-mono text-[12px] uppercase tracking-wider shrink-0 ${tagClass}`}>
          {tag}
        </span>
      </div>

      {rows.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left min-w-[640px]">
            <thead>
              <tr className="border-b border-outline">
                <th
                  scope="col"
                  className="w-[34%] py-2 pr-4 font-label text-[12px] uppercase tracking-wider text-on-surface-variant"
                >
                  Substance / Requirement
                </th>
                <th
                  scope="col"
                  className="w-[22%] py-2 pr-4 font-label text-[12px] uppercase tracking-wider text-on-surface-variant"
                >
                  Limit / Status
                </th>
                <th
                  scope="col"
                  className="w-[44%] py-2 font-label text-[12px] uppercase tracking-wider text-on-surface-variant"
                >
                  Legal Source &amp; Enforcement
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline/65">
              {rows.map((row) => (
                <tr key={row.substance} className="align-top">
                  <td className="py-2.5 pr-4 font-body text-[15px] leading-snug font-semibold text-on-surface">
                    {row.substance}
                  </td>
                  <td
                    className={`py-2.5 pr-4 font-mono text-[14px] leading-snug font-medium tabular-nums ${statusClass}`}
                  >
                    {row.limitStatus}
                  </td>
                  <td className="py-2.5 font-body text-[15px] leading-snug text-on-surface-variant">
                    {row.legalSource}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="py-3 font-body text-[15px] leading-snug text-on-surface-variant">
          {emptyLabel}
        </p>
      )}
    </section>
  );
}
