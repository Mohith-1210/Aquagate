import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as auditPost } from "@/app/api/audit/route";
import * as fdaClient from "@/lib/compliance/fda-client";
import * as geminiOcrClient from "@/lib/extraction/gemini-ocr-client";
import { FieldProvenanceSchema, StoredAuditRecordSchema } from "@/lib/security/schemas";
import type { AuditRunResult } from "@/types/audit";
import { buildFormDataRequest } from "./fixtures/pdf-dossier-fixtures";

function loadSampleFiles(lotDir: string): File[] {
  const fullDir = path.resolve(process.cwd(), "samples", lotDir);
  return fs
    .readdirSync(fullDir)
    .filter((name) => name.endsWith(".pdf"))
    .sort()
    .map((name) => {
      const buf = fs.readFileSync(path.join(fullDir, name));
      return new File([new Uint8Array(buf)], name, { type: "application/pdf" });
    });
}

describe("POST /api/audit FieldProvenance integration", () => {
  beforeAll(() => {
    vi.spyOn(fdaClient, "getLiveFdaRefusals").mockResolvedValue({
      source: "local-fallback-cache",
      sourceLabel: "FDA Import Refusals Offline Cache (Mocked)",
      checkedAt: "2026-11-30T10:00:00Z",
      activeAlerts: ["16-124", "16-127", "16-129"],
      recentRefusals: [],
    });
    vi.spyOn(geminiOcrClient, "runGeminiStructuredAndOcrExtraction").mockResolvedValue(null);
    vi.spyOn(geminiOcrClient, "runGeminiIsolatedDoc04Ocr").mockResolvedValue(null);
  });

  beforeEach(() => {
    vi.stubEnv("GEMINI_API_KEY", "");
  });

  afterAll(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("emits Zod-valid deciding provenance rows for every sample lot", async () => {
    const sampleFolders = [
      "lot-01-blocked-lot-in-2026-0842",
      "lot-02-cleared-export",
      "lot-03-split-market-withdrawal",
      "lot-04-hold-recertification",
      "lot-05-poisoned-dossier",
    ];

    for (const [i, folder] of sampleFolders.entries()) {
      const fd = new FormData();
      loadSampleFiles(folder).forEach((f) => fd.append("files", f));

      const res = await auditPost(buildFormDataRequest("/api/audit", fd, `203.0.114.${10 + i}`));
      expect(res.status).toBe(200);
      const body = (await res.json()) as AuditRunResult;

      const parsed = StoredAuditRecordSchema.safeParse(body);
      expect(parsed.success).toBe(true);
      expect(Array.isArray(body.provenance)).toBe(true);
      expect((body.provenance ?? []).every((p) => FieldProvenanceSchema.safeParse(p).success)).toBe(true);
      expect((body.provenance ?? []).length).toBeGreaterThanOrEqual(10);
      expect((body.provenance ?? []).every((p) => p.page === 1)).toBe(true);
    }
  }, 30_000);
});
