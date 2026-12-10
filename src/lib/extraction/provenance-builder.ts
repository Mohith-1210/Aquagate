/**
 * @module extraction/provenance-builder
 * Pure deterministic builder for `FieldProvenance[]`, deriving source tier, agreement status,
 * 1-based page numbers, and sanitized <=120-char source snippets without LLM self-reported confidence.
 */
import {
  normalizeDateToIso,
  type CanonicalAnalyteKey,
  type DeterministicDossierResult,
} from "@/lib/extraction/deterministic-parser";
import { normalizeGeminiKey } from "@/lib/extraction/doc04-trace-verifier";
import type { GeminiParsedResponse } from "@/lib/extraction/gemini-ocr-client";
import { canonicalizeInputSubstanceName } from "@/lib/extraction/input-log-parser";
import type { Tier1ExtractedDoc } from "@/lib/extraction/pdf-text-tier1";
import {
  locateAnalyteInDocPages,
  locateInDocPages,
  sanitizeProvenanceSnippet,
} from "@/lib/extraction/provenance-locator";
import type {
  ExtractedAnalyte,
  ExtractedInputUsage,
  ExtractedLotData,
  FieldProvenance,
  MandatoryDocKey,
  ProvenanceAgreement,
  ProvenanceSource,
} from "@/types/audit";

export { sanitizeProvenanceSnippet };

const SLOT_NUMBERS: Readonly<Record<MandatoryDocKey, 1 | 2 | 3 | 4 | 5>> = {
  caa_farm_id: 1,
  hatchery_cert: 2,
  input_log: 3,
  mpeda_epht: 4,
  harvest_slip: 5,
};

function deriveScalarAgreement(opts: {
  isScannedDoc: boolean;
  detVal: string;
  gemVal: string;
  normalizer?: (v: string) => string;
}): { source: ProvenanceSource; agreement: ProvenanceAgreement } {
  if (opts.isScannedDoc) return { source: "ocr", agreement: "OCR_ONLY" };
  const norm = opts.normalizer ?? ((v: string) => v.trim().toLowerCase());
  const dNorm = opts.detVal ? norm(opts.detVal) : "";
  const gNorm = opts.gemVal ? norm(opts.gemVal) : "";
  if (dNorm && gNorm) {
    return { source: "text-layer", agreement: dNorm === gNorm ? "VERIFIED" : "CONFLICT" };
  }
  if (dNorm) return { source: "text-layer", agreement: "SINGLE_SOURCE" };
  return { source: "gemini-json", agreement: "SINGLE_SOURCE" };
}

function findValidGeminiLabItem(analyteKey: string, doc04Source: GeminiParsedResponse | null) {
  const items = (doc04Source?.labAnalytesUgKg ?? []).filter((g) => {
    const rawKey = typeof g.key === "string" ? g.key : typeof g.name === "string" ? g.name : "";
    const k = normalizeGeminiKey(rawKey);
    return k === analyteKey || (analyteKey === "aoz" && k === "nitrofurans");
  });
  return items.find(
    (g) =>
      g.readingStatus === "nd" ||
      (typeof g.measuredUgKg === "number" && Number.isFinite(g.measuredUgKg) && g.measuredUgKg >= 0)
  );
}

function readGeminiNumericUgKg(item: NonNullable<GeminiParsedResponse["labAnalytesUgKg"]>[number]): number {
  if (item.readingStatus === "nd") return 0;
  return typeof item.measuredUgKg === "number" ? item.measuredUgKg : 0;
}

function deriveAnalyteAgreement(
  det: DeterministicDossierResult,
  analyte: ExtractedAnalyte,
  doc04Source: GeminiParsedResponse | null,
  doc04IsScanned: boolean
): { source: ProvenanceSource; agreement: ProvenanceAgreement } {
  if (doc04IsScanned) return { source: "ocr", agreement: "OCR_ONLY" };
  const detMatch = det.extracted.labAnalytesUgKg.find((a) => a.key === analyte.key);
  const detVal = detMatch?.measuredUgKg ?? 0;
  const detPresent = Boolean(detMatch && (detMatch.explicitlyPrinted === true || detVal > 0));
  const gemValid = findValidGeminiLabItem(analyte.key, doc04Source);

  if (!gemValid) return { source: "text-layer", agreement: "SINGLE_SOURCE" };
  if (!detPresent) return { source: "gemini-json", agreement: "SINGLE_SOURCE" };

  const gemVal = readGeminiNumericUgKg(gemValid);
  const tol = Math.max(0.001, Math.max(detVal, gemVal) * 0.01);
  return {
    source: "text-layer",
    agreement: Math.abs(detVal - gemVal) <= tol ? "VERIFIED" : "CONFLICT",
  };
}

function formatAnalyteProvenanceValue(analyte: ExtractedAnalyte): string {
  if (analyte.measuredUgKg > 0) return `${analyte.measuredUgKg} ug/kg (LC-MS/MS)`;
  if (analyte.explicitlyPrinted === true) return "ND (0.00 ug/kg)";
  return "Not reported on Doc 04";
}

function buildAnalyteProvenanceRows(params: {
  extracted: ExtractedLotData;
  det: DeterministicDossierResult;
  doc04: Tier1ExtractedDoc | undefined;
  doc04Source: GeminiParsedResponse | null;
}): FieldProvenance[] {
  const { extracted, det, doc04, doc04Source } = params;
  const doc04Name = doc04?.file.name ?? det.doc04FileName;
  const doc04IsScanned = Boolean(doc04 && !doc04.isDigitalText);

  return extracted.labAnalytesUgKg.map((analyte) => {
    const { source, agreement } = deriveAnalyteAgreement(det, analyte, doc04Source, doc04IsScanned);
    const valText = formatAnalyteProvenanceValue(analyte);
    const isReported = analyte.measuredUgKg > 0 || analyte.explicitlyPrinted === true;
    const loc = isReported
      ? locateAnalyteInDocPages(doc04, analyte, `${analyte.name}: ${valText}`)
      : { page: null, rawSnippet: sanitizeProvenanceSnippet(`${analyte.name}: ${valText}`) };
    return {
      fieldKey: `doc04.${analyte.key}.valueUgKg`,
      label: `${analyte.name} residue`,
      docSlot: 4,
      docName: doc04Name,
      value: valText,
      rawSnippet: loc.rawSnippet,
      page: doc04IsScanned ? null : loc.page,
      source,
      agreement,
      decidesVerdict: true,
    };
  });
}

function pickGeminiInputForApplication(
  inp: ExtractedInputUsage,
  geminiInputs: NonNullable<GeminiParsedResponse["inputsUsed"]>,
  usedIndices: Set<number>
) {
  const target = canonicalizeInputSubstanceName(inp.name).toLowerCase();
  const candidates = geminiInputs
    .map((g, index) => ({
      g,
      index,
      name: canonicalizeInputSubstanceName(g.name ?? "").toLowerCase(),
      date: normalizeDateToIso(g.applicationDate ?? undefined) ?? "",
    }))
    .filter((c) => c.name === target && !usedIndices.has(c.index));

  const exactMatch = candidates.find((c) => c.date === inp.applicationDate);
  const chosen = exactMatch ?? candidates[0];
  if (!chosen) return null;
  usedIndices.add(chosen.index);
  return chosen;
}

function buildTreatmentProvenanceRows(params: {
  extracted: ExtractedLotData;
  det: DeterministicDossierResult;
  doc03: Tier1ExtractedDoc | undefined;
  gemini: GeminiParsedResponse | null;
}): FieldProvenance[] {
  const { extracted, det, doc03, gemini } = params;
  const doc03Name = doc03?.file.name ?? "03_Farm_Input_Medicine_Log.pdf";
  const doc03IsScanned = Boolean(doc03 && !doc03.isDigitalText);
  const geminiInputs = gemini?.inputsUsed ?? [];
  const usedGemIndices = new Set<number>();

  return extracted.inputsUsed.map((inp, idx) => {
    const target = canonicalizeInputSubstanceName(inp.name).toLowerCase();
    const detMatch = det.extracted.inputsUsed.find(
      (d) =>
        canonicalizeInputSubstanceName(d.name).toLowerCase() === target &&
        d.applicationDate === inp.applicationDate
    );
    const gemChoice = pickGeminiInputForApplication(inp, geminiInputs, usedGemIndices);
    const detSig = detMatch ? `${target}|${detMatch.applicationDate}|${detMatch.withdrawalDays ?? 0}` : "";
    const gemSig = gemChoice
      ? `${target}|${gemChoice.date || "missing-date"}|${gemChoice.g.withdrawalDays ?? 0}`
      : "";
    const { source, agreement } = deriveScalarAgreement({
      isScannedDoc: doc03IsScanned,
      detVal: detSig,
      gemVal: gemSig,
    });
    const wdLabel =
      typeof inp.withdrawalDays === "number" && inp.withdrawalDays > 0
        ? `${inp.withdrawalDays}d withdrawal`
        : "no withdrawal";
    const valStr = `${inp.name} | Applied: ${inp.applicationDate} | ${wdLabel}`;
    const loc = locateInDocPages(doc03, [inp.name, inp.applicationDate], valStr);
    return {
      fieldKey: `doc03.treatment[${idx}].drug`,
      label: `Farm Input ${idx + 1}: ${inp.name}`,
      docSlot: 3,
      docName: inp.sourceFile || doc03Name,
      value: valStr,
      rawSnippet: loc.rawSnippet,
      page: doc03IsScanned ? null : loc.page,
      source,
      agreement,
      decidesVerdict: true,
    };
  });
}

function normalizePondCompare(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/\bPOND\b/g, "")
    .replace(/[-_\s]/g, "")
    .trim();
}

function buildCoreIdProvenanceRows(params: {
  extracted: ExtractedLotData;
  det: DeterministicDossierResult;
  gemini: GeminiParsedResponse | null;
  bySlot: Map<MandatoryDocKey, Tier1ExtractedDoc>;
}): FieldProvenance[] {
  const { extracted, det, gemini, bySlot } = params;
  const specs: Array<{
    fieldKey: string;
    label: string;
    slotKey: MandatoryDocKey;
    value: string;
    detVal: string;
    gemVal: string;
    normalizer?: (v: string) => string;
  }> = [
    {
      fieldKey: "all.farmId",
      label: "CAA Farm ID",
      slotKey: "caa_farm_id",
      value: extracted.farmId,
      detVal: det.extracted.farmId !== "UNSPECIFIED-FARM-ID" ? det.extracted.farmId : "",
      gemVal: gemini?.farmId?.trim() ?? "",
    },
    {
      fieldKey: "all.pondNumber",
      label: "Pond Number",
      slotKey: "caa_farm_id",
      value: extracted.pondNumber,
      detVal: det.extracted.pondNumber,
      gemVal: gemini?.pondNumber?.trim() ?? "",
      normalizer: normalizePondCompare,
    },
    {
      fieldKey: "all.lotId",
      label: "Harvest Lot ID",
      slotKey: "harvest_slip",
      value: extracted.lotId,
      detVal: det.extracted.lotId !== "LOT-UNSPECIFIED" ? det.extracted.lotId : "",
      gemVal: gemini?.lotId?.trim() ?? "",
    },
    {
      fieldKey: "all.species",
      label: "Aquaculture Species",
      slotKey: "caa_farm_id",
      value: extracted.species,
      detVal: det.extracted.species,
      gemVal: gemini?.species?.trim() ?? "",
    },
  ];

  return specs.map((spec) => {
    const doc = bySlot.get(spec.slotKey);
    const isScanned = Boolean(doc && !doc.isDigitalText);
    const { source, agreement } = deriveScalarAgreement({
      isScannedDoc: isScanned,
      detVal: spec.detVal,
      gemVal: spec.gemVal,
      normalizer: spec.normalizer,
    });
    const shortPond = spec.fieldKey === "all.pondNumber" ? spec.value.replace(/-/g, "") : "";
    const loc = locateInDocPages(doc, [spec.value, shortPond], `${spec.label}: ${spec.value}`);
    return {
      fieldKey: spec.fieldKey,
      label: spec.label,
      docSlot: SLOT_NUMBERS[spec.slotKey],
      docName: doc?.file.name ?? `${spec.slotKey}.pdf`,
      value: spec.value,
      rawSnippet: loc.rawSnippet,
      page: isScanned ? null : loc.page,
      source,
      agreement,
      decidesVerdict: true,
    };
  });
}

function buildSingleDateProvenanceRow(opts: {
  fieldKey: string;
  label: string;
  docSlot: 4 | 5;
  doc: Tier1ExtractedDoc | undefined;
  fallbackName: string;
  value: string;
  detVal: string;
  gemVal: string;
  needles: string[];
  fallbackSnippet: string;
}): FieldProvenance {
  const isScanned = Boolean(opts.doc && !opts.doc.isDigitalText);
  const { source, agreement } = deriveScalarAgreement({
    isScannedDoc: isScanned,
    detVal: opts.detVal,
    gemVal: opts.gemVal,
  });
  const loc = locateInDocPages(opts.doc, opts.needles, opts.fallbackSnippet);
  return {
    fieldKey: opts.fieldKey,
    label: opts.label,
    docSlot: opts.docSlot,
    docName: opts.doc?.file.name ?? opts.fallbackName,
    value: opts.value,
    rawSnippet: loc.rawSnippet,
    page: isScanned ? null : loc.page,
    source,
    agreement,
    decidesVerdict: true,
  };
}

function buildKeyDateRows(params: {
  extracted: ExtractedLotData;
  det: DeterministicDossierResult;
  gemini: GeminiParsedResponse | null;
  doc04Source: GeminiParsedResponse | null;
  bySlot: Map<MandatoryDocKey, Tier1ExtractedDoc>;
}): FieldProvenance[] {
  const { extracted, det, gemini, doc04Source, bySlot } = params;
  const issueVal = extracted.ephtIssueDate || "Unverified";
  const harvestVal = extracted.harvestDate || "Unverified";
  const gemPlannedHarvest =
    gemini?.harvestDateKind === "planned" ? (normalizeDateToIso(gemini?.harvestDate ?? undefined) ?? "") : "";

  return [
    buildSingleDateProvenanceRow({
      fieldKey: "doc04.epht.issueDate",
      label: "e-PHT Issue Date",
      docSlot: 4,
      doc: bySlot.get("mpeda_epht"),
      fallbackName: det.doc04FileName,
      value: issueVal,
      detVal: det.hasExplicitIssueDate ? det.extracted.ephtIssueDate : "",
      gemVal: normalizeDateToIso(doc04Source?.ephtIssueDate ?? undefined) ?? "",
      needles: [issueVal, "Issue Date"],
      fallbackSnippet: `Certificate Issue Date: ${issueVal}`,
    }),
    buildSingleDateProvenanceRow({
      fieldKey: "doc05.harvestDate",
      label: "Planned Harvest Date",
      docSlot: 5,
      doc: bySlot.get("harvest_slip"),
      fallbackName: "05_Harvest_Batch_Slip.pdf",
      value: harvestVal,
      detVal: det.hasExplicitHarvestDate ? det.extracted.harvestDate : "",
      gemVal: gemPlannedHarvest,
      needles: [harvestVal, "Planned Harvest"],
      fallbackSnippet: `Planned Harvest Date: ${harvestVal}`,
    }),
  ];
}

/**
 * Builds deterministic provenance rows across all verdict-deciding fields
 * (Doc 04 residues & issue date, Doc 05 planned harvest date, Doc 03 treatments, and 4 cross-doc IDs).
 */
export function buildDossierProvenance(params: {
  extracted: ExtractedLotData;
  det: DeterministicDossierResult;
  tier1Docs: Tier1ExtractedDoc[];
  gemini: GeminiParsedResponse | null;
  geminiDoc04Isolated: GeminiParsedResponse | null;
  analytesMap?: Record<CanonicalAnalyteKey, number>;
}): FieldProvenance[] {
  const bySlot = new Map<MandatoryDocKey, Tier1ExtractedDoc>();
  for (const d of params.tier1Docs) {
    if (!bySlot.has(d.docType)) bySlot.set(d.docType, d);
  }
  const doc04 = bySlot.get("mpeda_epht");
  const doc04IsScanned = Boolean(doc04 && !doc04.isDigitalText);
  const doc04Source = doc04IsScanned ? params.geminiDoc04Isolated : params.gemini;

  return [
    ...buildAnalyteProvenanceRows({
      extracted: params.extracted,
      det: params.det,
      doc04,
      doc04Source,
    }),
    ...buildKeyDateRows({
      extracted: params.extracted,
      det: params.det,
      gemini: params.gemini,
      doc04Source,
      bySlot,
    }),
    ...buildTreatmentProvenanceRows({
      extracted: params.extracted,
      det: params.det,
      doc03: bySlot.get("input_log"),
      gemini: params.gemini,
    }),
    ...buildCoreIdProvenanceRows({
      extracted: params.extracted,
      det: params.det,
      gemini: params.gemini,
      bySlot,
    }),
  ];
}
