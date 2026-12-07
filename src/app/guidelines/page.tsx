"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AppIcon } from "@/components/AppIcon";
import { AppShell } from "@/components/AppShell";
import { ShaphariSamplingCalculator } from "@/components/guidelines/ShaphariSamplingCalculator";
import { GuidelinesSectionTable, type GuidelineRow } from "@/components/guidelines/GuidelinesSectionTable";
import fdaFallback from "@/data/fda-refusals-fallback.json";
import rules from "@/data/regulatory-rules.json";
import type { FdaRefusalsContext } from "@/types/audit";

type RegionKey = "caa" | "usa" | "eu" | "japan" | "china";

const REGION_TABS: { key: RegionKey; label: string }[] = [
  { key: "caa", label: "India CAA (75 Bans)" },
  { key: "usa", label: "USA (FDA)" },
  { key: "eu", label: "European Union (RPAs)" },
  { key: "japan", label: "Japan (MHLW)" },
  { key: "china", label: "China (GACC)" },
];

function getRegionGuidelines(region: RegionKey) {
  switch (region) {
    case "caa":
      return rules.guidelinesDirectory.caa;
    case "usa":
      return rules.guidelinesDirectory.usa;
    case "eu":
      return rules.guidelinesDirectory.eu;
    case "japan":
      return rules.guidelinesDirectory.japan;
    case "china":
      return rules.guidelinesDirectory.china;
  }
}

/** Searchable 5-jurisdiction regulatory threshold and live US FDA border alerts reference page. */
export default function CountryGuidelinesPage() {
  const [activeRegion, setActiveRegion] = useState<RegionKey>("caa");
  const [query, setQuery] = useState("");
  const [fdaRadar, setFdaRadar] = useState<FdaRefusalsContext>({
    source: "local-fallback-cache",
    sourceLabel: `FDA Import Refusals Cache (${fdaFallback.cachedAt})`,
    checkedAt: fdaFallback.cachedAt,
    activeAlerts: fdaFallback.activeAlerts.map((a) => a.importAlert),
    recentRefusals: fdaFallback.recentRefusals,
  });

  useEffect(() => {
    if (activeRegion !== "usa") return;
    let cancelled = false;
    fetch("/api/fda-refusals")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: FdaRefusalsContext | null) => {
        if (!cancelled && data) setFdaRadar(data);
      })
      .catch(() => {
        // Keep local fallback cache
      });
    return () => {
      cancelled = true;
    };
  }, [activeRegion]);

  const handleSelectRegion = useCallback((region: RegionKey) => {
    setActiveRegion(region);
  }, []);

  const q = query.trim().toLowerCase();
  const data = getRegionGuidelines(activeRegion);

  const bannedRows: GuidelineRow[] = useMemo(
    () =>
      (!q ? data.banned : data.banned.filter((item) => JSON.stringify(item).toLowerCase().includes(q))).map(
        (b) => ({
          substance: b.name,
          limitStatus: b.code,
          legalSource: b.note,
        })
      ),
    [data.banned, q]
  );

  const mrlRows: GuidelineRow[] = useMemo(
    () =>
      (!q ? data.mrls : data.mrls.filter((item) => JSON.stringify(item).toLowerCase().includes(q))).map(
        (m) => ({
          substance: m.name,
          limitStatus: m.limit,
          legalSource: m.note,
        })
      ),
    [data.mrls, q]
  );

  const validityRows: GuidelineRow[] = useMemo(
    () =>
      (!q
        ? data.validity
        : data.validity.filter((item) => JSON.stringify(item).toLowerCase().includes(q))
      ).map((v) => ({
        substance: v.rule,
        limitStatus: v.window,
        legalSource: v.detail,
      })),
    [data.validity, q]
  );

  const enforcementRows: GuidelineRow[] = useMemo(
    () =>
      (!q
        ? data.enforcement
        : data.enforcement.filter((item) => JSON.stringify(item).toLowerCase().includes(q))
      ).map((e) => ({
        substance: e.mechanism,
        limitStatus: e.threshold,
        legalSource: e.action,
      })),
    [data.enforcement, q]
  );

  const matchCountsByRegion = useMemo(() => {
    if (!q) return null;
    const out = new Map<RegionKey, number>();
    const regions: RegionKey[] = ["caa", "usa", "eu", "japan", "china"];
    for (const k of regions) {
      const reg = getRegionGuidelines(k);
      out.set(
        k,
        reg.banned.filter((i) => JSON.stringify(i).toLowerCase().includes(q)).length +
          reg.mrls.filter((i) => JSON.stringify(i).toLowerCase().includes(q)).length +
          reg.validity.filter((i) => JSON.stringify(i).toLowerCase().includes(q)).length +
          reg.enforcement.filter((i) => JSON.stringify(i).toLowerCase().includes(q)).length
      );
    }
    return out;
  }, [q]);

  return (
    <AppShell activeNav="guidelines">
      <div className="max-w-5xl w-full mx-auto px-6 sm:px-gutter-xl py-6 flex flex-col gap-6">
        <header className="border-b border-outline pb-4 flex flex-col gap-3.5">
          <div>
            <h1 className="font-headline text-[30px] leading-[36px] sm:text-headline-lg text-on-surface">
              Country Guidelines &amp; Regulatory Reference
            </h1>
            <p className="font-body text-[15px] leading-snug text-on-surface-variant mt-1 max-w-3xl">
              Authoritative zero-tolerance prohibitions, numeric MRL / RPA tolerances, pre-harvest certificate
              validity, and border enforcement mechanics enforced by AquaGate.
            </p>
          </div>

          <label htmlFor="guideline-search" className="relative flex items-center w-full">
            <span className="sr-only">Filter substances, alerts, or legal regulations</span>
            <AppIcon
              name="search"
              className="w-[18px] h-[18px] text-on-surface-variant absolute left-4 pointer-events-none"
            />
            <input
              id="guideline-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter chemicals, import alerts, or regulations — e.g. Chloramphenicol, 16-124, 2019/1871, CIFER, Oxytetracycline..."
              className="w-full pl-11 pr-4 py-2.5 rounded-full bg-surface-elevated border border-outline text-on-surface font-body text-[15px] leading-snug placeholder:text-on-surface-variant focus:border-terracotta focus:ring-1 focus:ring-terracotta"
            />
          </label>

          <div
            className="flex flex-wrap items-center gap-gutter-sm pt-0.5"
            role="tablist"
            aria-label="Regulatory jurisdictions"
          >
            {REGION_TABS.map((tab) => {
              const active = activeRegion === tab.key;
              const matchCount = matchCountsByRegion?.get(tab.key);
              return (
                <button
                  key={tab.key}
                  id={`tab-${tab.key}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`panel-${tab.key}`}
                  onClick={() => handleSelectRegion(tab.key)}
                  className={
                    active
                      ? "px-4 py-1.5 rounded-full bg-espresso text-on-espresso font-label text-label-sm cursor-pointer inline-flex items-center gap-1.5"
                      : "px-4 py-1.5 rounded-full bg-surface-elevated border border-outline text-on-surface hover:border-outline-strong font-label text-label-sm cursor-pointer inline-flex items-center gap-1.5"
                  }
                >
                  <span>{tab.label}</span>
                  {matchCount !== undefined && (
                    <span
                      className={`font-mono text-[11px] px-1.5 py-0.2 rounded-full ${
                        active ? "bg-terracotta text-on-terracotta" : "bg-surface-subtle text-on-surface"
                      }`}
                    >
                      {matchCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </header>

        <div
          id={`panel-${activeRegion}`}
          role="tabpanel"
          aria-labelledby={`tab-${activeRegion}`}
          className="flex flex-col gap-6 pb-4"
        >
          <section className="flex flex-col gap-1 border-b border-outline pb-4">
            <p className="font-mono text-[12px] text-on-terracotta-soft uppercase tracking-wider">
              {data.authorityHeader}
            </p>
            <p className="font-body text-[15px] leading-snug text-on-surface max-w-4xl">
              {data.regulatorySummary}
            </p>
          </section>

          <GuidelinesSectionTable
            id="sec-prohibited"
            title="1. Zero-Tolerance Prohibited Substances"
            tag="Immediate Lot Rejection"
            tagClass="text-on-crimson-soft"
            statusClass="text-on-crimson-soft"
            rows={bannedRows}
            emptyLabel={`No prohibited substances match “${query}” in ${data.label}.`}
          />

          <GuidelinesSectionTable
            id="sec-mrls"
            title="2. Permitted Maximum Residue Limits (MRL / RPA in µg/kg)"
            tag="Muscle Thresholds"
            tagClass="text-on-ochre-soft"
            statusClass="text-on-surface"
            rows={mrlRows}
            emptyLabel={`No MRL entries match “${query}” in ${data.label}.`}
          />

          <GuidelinesSectionTable
            id="sec-certificates"
            title="3. Mandatory Pre-Harvest & Export Certificates"
            tag="Dossier Validity"
            tagClass="text-on-sage-soft"
            statusClass="text-on-sage-soft"
            rows={validityRows}
            emptyLabel={`No certificate rules match “${query}” in ${data.label}.`}
          />

          <GuidelinesSectionTable
            id="sec-enforcement"
            title="4. Border Sampling & Enforcement Rules"
            tag="Port Controls"
            tagClass="text-on-surface-variant"
            statusClass="text-on-terracotta-soft"
            rows={enforcementRows}
            emptyLabel={`No enforcement rules match “${query}” in ${data.label}.`}
          />

          {activeRegion === "caa" && <ShaphariSamplingCalculator />}

          {activeRegion === "usa" && (
            <section aria-labelledby="sec-fda-radar" className="flex flex-col gap-2 pt-2">
              <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-outline-strong pb-1.5">
                <h2 id="sec-fda-radar" className="font-headline text-headline-md text-on-surface">
                  Live US FDA Border Refusals Radar
                </h2>
                <span className="font-mono text-[12px] text-on-surface-variant uppercase tracking-wider shrink-0">
                  {fdaRadar.source === "live-fda-api" ? "Live FDA API" : fdaRadar.sourceLabel}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left min-w-[640px]">
                  <thead>
                    <tr className="border-b border-outline">
                      <th
                        scope="col"
                        className="w-[34%] py-2 pr-4 font-label text-[12px] uppercase tracking-wider text-on-surface-variant"
                      >
                        Substance / Product
                      </th>
                      <th
                        scope="col"
                        className="w-[22%] py-2 pr-4 font-label text-[12px] uppercase tracking-wider text-on-surface-variant"
                      >
                        Import Alert / Date
                      </th>
                      <th
                        scope="col"
                        className="w-[44%] py-2 font-label text-[12px] uppercase tracking-wider text-on-surface-variant"
                      >
                        Origin &amp; Enforcement Action
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline/65">
                    {fdaRadar.recentRefusals.map((ref, idx) => (
                      <tr key={`${ref.importAlert}-${idx}`} className="align-top">
                        <td className="py-2.5 pr-4 font-body text-[15px] leading-snug font-semibold text-on-surface">
                          {ref.substance}
                          <div className="font-normal text-[13px] text-on-surface-variant">{ref.product}</div>
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-[14px] leading-snug font-medium tabular-nums text-on-crimson-soft">
                          IA {ref.importAlert} · {ref.refusalDate}
                        </td>
                        <td className="py-2.5 font-body text-[15px] leading-snug text-on-surface-variant">
                          {ref.origin} — {ref.action}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      </div>
    </AppShell>
  );
}
