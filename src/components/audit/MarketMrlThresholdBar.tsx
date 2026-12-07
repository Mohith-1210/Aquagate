"use client";

import React from "react";
import type { MarketThresholdBarData, MarketVerdictCard } from "@/types/audit";

/** Shared inspection duration constant re-exported cleanly for sibling display modules. */
export const LIVE_AGENT_TOTAL_MS = 11000;

function deriveFallbackThresholdBar(m: MarketVerdictCard): MarketThresholdBarData {
  if (m.thresholdBar) return m.thresholdBar;
  const numFrom = (s: string) => {
    const match = /\d+\.\d+|\d+/.exec(s);
    return match ? Number(match[0]) : 0;
  };
  const measuredValue = numFrom(m.measured);
  const limitValue =
    m.limit.toLowerCase().includes("zero") || m.limit.toLowerCase().includes("not") ? 0 : numFrom(m.limit);
  return {
    analyte: m.measured.includes("e-PHT") ? "e-PHT Validity" : "Residue Screen",
    measuredValue,
    limitValue,
    unit: m.measured.includes("e-PHT") ? "days" : "µg/kg",
    isZeroTolerance: limitValue === 0 && m.status === "Fail",
  };
}

function formatLimitLabel(bar: MarketThresholdBarData, isZeroTol: boolean): string {
  if (isZeroTol) return "0.00";
  if (bar.unit === "days" || bar.unit === "conflict") {
    return `${bar.limitValue}${bar.unit === "days" ? "d" : ""}`;
  }
  return bar.limitValue < 1 ? bar.limitValue.toFixed(2) : bar.limitValue.toFixed(1);
}

function formatMeasuredRatio(bar: MarketThresholdBarData, limitLabel: string): string {
  if (bar.unit === "days") return `${bar.measuredValue}d / ${limitLabel}`;
  if (bar.unit === "conflict") return "Mismatch";
  return `${bar.measuredValue.toFixed(bar.measuredValue < 10 ? 2 : 1)} / ${limitLabel}`;
}

function UnavailableThresholdGauge({
  market,
  bar,
}: {
  market: MarketVerdictCard;
  bar: MarketThresholdBarData;
}) {
  const isConflict = bar.unit === "conflict";
  return (
    <div className="flex flex-col gap-1 pt-1.5 border-t border-outline">
      <div className="flex items-center justify-between gap-1 font-mono text-[10px] text-on-crimson-soft">
        <span className="truncate">{bar.analyte}</span>
        <span className="shrink-0">{isConflict ? "Panel incomplete" : "Unverified"}</span>
      </div>
      <div className="font-mono text-[10px] text-on-surface-variant leading-snug">
        {isConflict
          ? "Missing core analyte reading — gauge omitted"
          : market.reason || "e-PHT age window unverified — threshold gauge omitted"}
      </div>
    </div>
  );
}

/** Accessible visual residue bar comparing measured value against regulatory market MRL/RPA. */
export function MarketMrlThresholdBar({ market }: { market: MarketVerdictCard }) {
  const bar = deriveFallbackThresholdBar(market);
  if (bar.unavailable) return <UnavailableThresholdGauge market={market} bar={bar} />;

  const isZeroTol = Boolean(bar.isZeroTolerance) && bar.limitValue === 0;
  const scaleMax = isZeroTol
    ? Math.max(bar.measuredValue * 1.35, 0.3)
    : Math.max(bar.limitValue * 1.5, bar.measuredValue * 1.25, 0.3);
  const measuredPct =
    bar.measuredValue <= 0 ? 0 : Math.min(100, Math.max(6, (bar.measuredValue / scaleMax) * 100));
  const limitPct = isZeroTol ? 5 : Math.min(92, Math.max(8, (bar.limitValue / scaleMax) * 100));

  const fillColor =
    market.tone === "crimson" ? "bg-crimson" : market.tone === "ochre" ? "bg-ochre" : "bg-sage";
  const markerColor = market.status === "Pass" ? "bg-espresso/75" : "bg-crimson";
  const limitLabel = formatLimitLabel(bar, isZeroTol);

  return (
    <div className="flex flex-col gap-1.5 pt-1.5 border-t border-outline">
      <div className="flex items-center justify-between gap-1 font-mono text-[10px] text-on-surface-variant">
        <span className="truncate">{bar.analyte}</span>
        <span className="shrink-0 tabular-nums">{formatMeasuredRatio(bar, limitLabel)}</span>
      </div>
      <div
        className="relative h-2.5 w-full rounded-full bg-surface-subtle border border-outline/80 overflow-visible"
        role="img"
        aria-label={`${market.name} ${bar.analyte}: measured ${bar.measuredValue} ${bar.unit} against limit ${limitLabel} ${bar.unit}`}
      >
        <div
          className={`absolute -top-0.5 -bottom-0.5 w-[2px] z-20 ${markerColor}`}
          style={{ left: `${limitPct}%` }}
          title={`Legal limit: ${limitLabel} ${bar.unit}`}
        />
        <div
          className={`h-full rounded-full transition-all duration-300 ${fillColor}`}
          style={{ width: `${measuredPct}%` }}
        />
      </div>
      <div className="flex items-center justify-between font-mono text-[10px] text-on-surface-variant">
        <span>0</span>
        <span
          className={
            market.status === "Pass" ? "text-on-surface-variant" : "text-on-crimson-soft font-semibold"
          }
        >
          {isZeroTol ? "Zero Tol. Marker" : `Limit ${limitLabel} ${bar.unit}`}
        </span>
      </div>
    </div>
  );
}
