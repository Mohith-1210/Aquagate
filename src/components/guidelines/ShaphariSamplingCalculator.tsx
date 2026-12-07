"use client";

import React, { useState } from "react";
import { AppIcon } from "@/components/AppIcon";
import { calculateShaphariClusterSamples } from "@/lib/compliance/shaphari-sampling";

/** Interactive MPEDA / SHAPHARI cluster sampling calculator (`ceil(√N) + 1`). */
export function ShaphariSamplingCalculator() {
  const [pondCountInput, setPondCountInput] = useState("9");
  const parsed = Number.parseInt(pondCountInput, 10);
  const safeN = Number.isFinite(parsed) && parsed >= 1 ? Math.min(500, parsed) : 1;
  const result = calculateShaphariClusterSamples(safeN);

  return (
    <section
      aria-labelledby="shaphari-calc-heading"
      className="rounded-lg border border-outline bg-surface-elevated p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
    >
      <div className="flex flex-col gap-1 max-w-xl">
        <div className="flex items-center gap-2">
          <AppIcon name="checklist" className="w-[18px] h-[18px] text-on-terracotta-soft shrink-0" />
          <h3 id="shaphari-calc-heading" className="font-title text-title-md text-on-surface">
            MPEDA / SHAPHARI Cluster Pond Calculator
          </h3>
        </div>
        <p className="font-body text-body-sm text-on-surface-variant">
          Enter active ponds (<span className="font-mono">N</span>) in the harvesting cluster to determine the
          randomized e-PHT pre-harvest sample count under{" "}
          <span className="font-mono text-on-surface">ceil(√N) + 1</span>.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3 shrink-0">
        <label
          htmlFor="shaphari-pond-count"
          className="flex items-center gap-2 font-label text-label-sm text-on-surface"
        >
          <span>Cluster Ponds (N):</span>
          <input
            id="shaphari-pond-count"
            type="number"
            min={1}
            max={500}
            value={pondCountInput}
            onChange={(e) => setPondCountInput(e.target.value)}
            className="w-20 rounded border border-outline bg-surface px-2.5 py-1.5 font-mono text-mono-sm text-on-surface focus:outline-none focus:border-espresso"
          />
        </label>

        <div className="rounded border border-sage/60 bg-sage-soft px-3.5 py-1.5 flex items-baseline gap-2">
          <span className="font-mono text-mono-md font-semibold text-on-sage-soft tabular-nums">
            {result.requiredPondsToSample} pond{result.requiredPondsToSample === 1 ? "" : "s"}
          </span>
          <span className="font-mono text-[11px] text-on-surface-variant">({result.formulaLabel})</span>
        </div>
      </div>
    </section>
  );
}
