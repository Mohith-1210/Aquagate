/**
 * Doc 04 (MPEDA e-PHT) analyte and issue-date evidence query builders.
 */

import rules from "@/data/regulatory-rules.json";
import type { AnalyteReadingsSummary } from "@/lib/guidance/doc-highlight-queries";
import {
  buildDateNeedleVariants,
  buildNumericNeedleVariants,
  findProvenanceMatch,
  makeFindingId,
  uniqueVariants,
  type CandidateQuery,
  type EvidenceQuery,
} from "@/lib/guidance/evidence-query-variants";
import type { AuditRunResult, ExtractedLotData } from "@/types/audit";

const LIMIT_EXCLUDE_TERMS = ["eu rpa", "rpa", "mrl", "limit", "threshold", "lod", "loq"] as const;
const EXCLUDE_LIMIT_RX = /(?:EU\s*RPA|\bRPA\b|\bMRL\b|\bLimit\b|threshold|\bLOD\b|\bLOQ\b|<\s*0\.)/i;
const FQ_CONTEXT_MAP = new Map<string, RegExp>([
  ["sarafloxacin", /sarafloxacin|fluoroquinolone/i],
  ["norfloxacin", /norfloxacin|fluoroquinolone/i],
  ["ofloxacin", /ofloxacin|fluoroquinolone/i],
  ["oxolinic_acid", /oxolinic|fluoroquinolone/i],
  ["flumequine", /flumequine|fluoroquinolone/i],
  ["ciprofloxacin", /ciprofloxacin|enrofloxacin/i],
]);

interface AnalyteQuerySpec {
  matches: (r: AnalyteReadingsSummary) => boolean;
  build: (r: AnalyteReadingsSummary, marketLine: string, auditResult: AuditRunResult | null) => EvidenceQuery;
}

const ANALYTE_QUERY_SPECS: ReadonlyArray<AnalyteQuerySpec> = [
  {
    matches: (r) => r.cap > 0,
    build: (r, marketLine, auditResult) => {
      const prov = findProvenanceMatch(auditResult?.provenance, 4, "chloramphenicol");
      const term = r.cap.toFixed(2);
      return {
        findingId: makeFindingId(4, "violation", "chloramphenicol"),
        docSlot: 4,
        kind: "violation",
        label: "Chloramphenicol",
        value: `${term} ug/kg`,
        needleVariants: buildNumericNeedleVariants(r.cap, 2),
        contextLabel: "Chloramphenicol",
        contextAliases: ["cap"],
        excludeTerms: [...LIMIT_EXCLUDE_TERMS],
        scoreKind: "residue",
        provenanceFieldKey: prov?.fieldKey,
        provenanceSnippet: prov?.rawSnippet,
        provenancePage: prov?.page,
        term,
        tagLabel: `Chloramphenicol = ${term} µg/kg · ${marketLine}`,
        tone: "crimson",
        contextRx: /chloramphenicol|\bcap\b/i,
        excludeLineRx: EXCLUDE_LIMIT_RX,
      };
    },
  },
  {
    matches: (r) => r.nitro > 0,
    build: (r, marketLine, auditResult) => {
      const prov = findProvenanceMatch(auditResult?.provenance, 4, r.nitroToken);
      const term = r.nitro.toFixed(2);
      return {
        findingId: makeFindingId(4, "violation", r.nitroToken),
        docSlot: 4,
        kind: "violation",
        label: r.nitroLabel,
        value: `${term} ug/kg`,
        needleVariants: buildNumericNeedleVariants(r.nitro, 2),
        contextLabel: r.nitroToken,
        contextAliases: ["nitrofuran", "aoz", "amoz", "ahd", "sem"],
        excludeTerms: [...LIMIT_EXCLUDE_TERMS],
        scoreKind: "residue",
        provenanceFieldKey: prov?.fieldKey,
        provenanceSnippet: prov?.rawSnippet,
        provenancePage: prov?.page,
        term,
        tagLabel: `${r.nitroLabel} = ${term} µg/kg · ${marketLine}`,
        tone: "crimson",
        contextRx: /(aoz|amoz|ahd|sem|dnsh|nitrofuran)/i,
        excludeLineRx: EXCLUDE_LIMIT_RX,
      };
    },
  },
  {
    matches: (r) => r.mg > 0,
    build: (r, marketLine, auditResult) => {
      const prov = findProvenanceMatch(auditResult?.provenance, 4, "malachite");
      const term = r.mg.toFixed(2);
      return {
        findingId: makeFindingId(4, "violation", "malachite_green"),
        docSlot: 4,
        kind: "violation",
        label: "Malachite Green",
        value: `${term} ug/kg`,
        needleVariants: buildNumericNeedleVariants(r.mg, 2),
        contextLabel: "Malachite Green",
        contextAliases: ["malachite", "lmg", "crystal violet"],
        excludeTerms: [...LIMIT_EXCLUDE_TERMS],
        scoreKind: "residue",
        provenanceFieldKey: prov?.fieldKey,
        provenanceSnippet: prov?.rawSnippet,
        provenancePage: prov?.page,
        term,
        tagLabel: `Malachite Green = ${term} µg/kg · ${marketLine}`,
        tone: "crimson",
        contextRx: /malachite|crystal\s*violet|\blmg\b/i,
        excludeLineRx: EXCLUDE_LIMIT_RX,
      };
    },
  },
  {
    matches: (r) => r.enro > 0,
    build: (r, marketLine, auditResult) => {
      const prov = findProvenanceMatch(auditResult?.provenance, 4, r.enroKey);
      const term = r.enro.toFixed(2);
      return {
        findingId: makeFindingId(4, "violation", r.enroKey),
        docSlot: 4,
        kind: "violation",
        label: r.enroName,
        value: `${term} ug/kg`,
        needleVariants: buildNumericNeedleVariants(r.enro, 2),
        contextLabel: r.enroName,
        contextAliases: ["fluoroquinolone", "enrofloxacin", "ciprofloxacin"],
        excludeTerms: [...LIMIT_EXCLUDE_TERMS],
        scoreKind: "residue",
        provenanceFieldKey: prov?.fieldKey,
        provenanceSnippet: prov?.rawSnippet,
        provenancePage: prov?.page,
        term,
        tagLabel: `${r.enroName} = ${term} µg/kg · ${marketLine}`,
        tone: "crimson",
        contextRx: FQ_CONTEXT_MAP.get(r.enroKey) ?? /enrofloxacin|fluoroquinolone/i,
        excludeLineRx: EXCLUDE_LIMIT_RX,
      };
    },
  },
  {
    matches: (r) => r.otc > 100,
    build: (r, marketLine, auditResult) => {
      const prov = findProvenanceMatch(auditResult?.provenance, 4, "oxytetracycline");
      const term = r.otc.toFixed(1);
      const tone: CandidateQuery["tone"] = r.otc > 2000 ? "crimson" : "ochre";
      return {
        findingId: makeFindingId(4, "violation", "oxytetracycline"),
        docSlot: 4,
        kind: "violation",
        label: "Oxytetracycline",
        value: `${term} ug/kg`,
        needleVariants: buildNumericNeedleVariants(r.otc, 1),
        contextLabel: "Oxytetracycline",
        contextAliases: ["otc"],
        excludeTerms: [...LIMIT_EXCLUDE_TERMS],
        scoreKind: "residue",
        provenanceFieldKey: prov?.fieldKey,
        provenanceSnippet: prov?.rawSnippet,
        provenancePage: prov?.page,
        term,
        tagLabel: `Oxytetracycline = ${term} µg/kg · ${marketLine}`,
        tone,
        contextRx: /oxytetracycline|\botc\b/i,
        excludeLineRx: EXCLUDE_LIMIT_RX,
      };
    },
  },
];

function buildEphtIssueDateQuery(
  ext: ExtractedLotData,
  expiredOrBad: boolean,
  auditResult: AuditRunResult | null
): EvidenceQuery {
  const issueProv = findProvenanceMatch(auditResult?.provenance, 4, "issue");
  const kind = expiredOrBad ? "violation" : "pass";
  return {
    findingId: makeFindingId(4, kind, "epht-issue-date"),
    docSlot: 4,
    kind,
    label: "e-PHT Issue Date",
    value: ext.ephtIssueDate,
    needleVariants: buildDateNeedleVariants(ext.ephtIssueDate),
    contextLabel: "Issue Date",
    contextAliases: ["Certificate Issue Date", "e-PHT Issue"],
    scoreKind: "date",
    provenanceFieldKey: issueProv?.fieldKey,
    provenanceSnippet: issueProv?.rawSnippet,
    provenancePage: issueProv?.page,
    term: ext.ephtIssueDate,
    tagLabel: expiredOrBad
      ? `e-PHT Issue ${ext.ephtIssueDate} (${ext.ePhtAgeDays}d > ${rules.mpedaShaphari.ePhtMaxValidityDays}d cap)`
      : `e-PHT ${ext.ephtIssueDate} (${ext.ePhtAgeDays}d <= ${rules.mpedaShaphari.ePhtMaxValidityDays}d cap)`,
    tone: expiredOrBad ? "crimson" : "sage",
  };
}

/** Builds audit-grounded queries for Doc 04 (MPEDA e-PHT lab residues and issue date). */
export function buildEphtQueries(
  ext: ExtractedLotData,
  r: AnalyteReadingsSummary,
  marketLine: string,
  auditResult: AuditRunResult | null
): EvidenceQuery[] {
  const list: EvidenceQuery[] = [];
  for (const spec of ANALYTE_QUERY_SPECS) {
    if (spec.matches(r)) list.push(spec.build(r, marketLine, auditResult));
  }
  if (ext.ephtIssueDate) {
    list.push(buildEphtIssueDateQuery(ext, r.expiredEpht || r.unverifiedEpht, auditResult));
  }

  const cleanCore = r.corePanelVerified && list.every((q) => q.kind === "pass");
  if (!cleanCore) return list;

  const cleanAnalyte = ext.labAnalytesUgKg.find((a) => a.measuredUgKg === 0 && a.explicitlyPrinted === true);
  if (cleanAnalyte) {
    const prov = findProvenanceMatch(auditResult?.provenance, 4, cleanAnalyte.key);
    list.push({
      findingId: makeFindingId(4, "pass", cleanAnalyte.key),
      docSlot: 4,
      kind: "pass",
      label: cleanAnalyte.name,
      value: "ND",
      needleVariants: uniqueVariants([cleanAnalyte.name]),
      contextLabel: cleanAnalyte.name,
      scoreKind: "generic",
      provenanceFieldKey: prov?.fieldKey,
      provenanceSnippet: prov?.rawSnippet,
      provenancePage: prov?.page,
      term: cleanAnalyte.name,
      tagLabel: `${cleanAnalyte.name}: ND Verified`,
      tone: "sage",
    });
  }
  return list;
}
