"use client";

import React from "react";
import { MarketMrlThresholdBar } from "@/components/audit/MarketMrlThresholdBar";
import type { AuditRunResult, MarketVerdictCard } from "@/types/audit";

const PILL_TONE: Record<"crimson" | "sage" | "ochre", string> = {
  crimson: "bg-crimson-soft text-on-crimson-soft",
  sage: "bg-sage-soft text-on-sage-soft",
  ochre: "bg-ochre-soft text-on-ochre-soft",
};

function resolveDisplayMarket(
  m: MarketVerdictCard,
  holdsAllMarkets: boolean,
  isRecertHold: boolean
): MarketVerdictCard {
  const heldOverPass = holdsAllMarkets && m.status === "Pass";
  const heldOverDelay = holdsAllMarkets && isRecertHold && m.status === "Delay";
  if (!heldOverPass && !heldOverDelay) return m;

  const displayStatus = isRecertHold ? "Fail" : "Delay";
  const displayTone = isRecertHold ? "crimson" : "ochre";
  const displayReason = heldOverPass
    ? `Residue limit met (${m.measured}) — export HELD pending lot clearance`
    : `${m.reason}; HELD pending dossier verification`;
  return { ...m, status: displayStatus, tone: displayTone, reason: displayReason };
}

/** 4-market MRL threshold comparison grid for USA, EU, Japan, and China. */
export function VerdictMarketCards({
  activeAudit,
  holdsAllMarkets,
}: {
  activeAudit: AuditRunResult;
  holdsAllMarkets: boolean;
}) {
  const isRecertHold =
    activeAudit.verdictLabel === "HOLD — RE-CERTIFICATION REQUIRED" ||
    activeAudit.verdictStatus === "Blocked";

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-sm items-stretch">
      {activeAudit.markets.map((m) => {
        const displayMarket = resolveDisplayMarket(m, holdsAllMarkets, isRecertHold);
        return (
          <div
            key={m.code}
            className="bg-surface border border-outline rounded p-gutter-sm flex flex-col justify-between gap-gutter-xs h-full"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-label text-label-lg text-on-surface">{displayMarket.name}</span>
              <span
                className={`px-2 py-0.5 rounded-full font-label text-label-sm shrink-0 ${PILL_TONE[displayMarket.tone]}`}
              >
                {displayMarket.status}
              </span>
            </div>
            <div className="font-mono text-mono-sm text-on-surface tabular-nums pt-1 border-t border-outline">
              <div>{displayMarket.measured}</div>
              <div className="text-on-surface-variant">Limit: {displayMarket.limit}</div>
            </div>
            <MarketMrlThresholdBar market={displayMarket} />
            <p className="font-body text-body-sm text-on-surface-variant pt-1 border-t border-outline">
              {displayMarket.reason}
            </p>
          </div>
        );
      })}
    </div>
  );
}
