import { afterEach, describe, expect, it, vi } from "vitest";
import { evaluateCompliance } from "@/lib/compliance/compliance-engine";
import { evaluateIntegrityAndVerdict } from "@/lib/compliance/integrity-engine";
import {
  buildUploadedAdditions,
  classifyFilesBatches,
  submitDossierAuditRequest,
} from "@/lib/client/audit-client";
import { extractFilesFromDataTransfer, isSupportedAuditFile } from "@/lib/client/directory-upload";
import {
  downloadBackupCsv,
  downloadBackupJson,
  eraseAllLocalData,
  getAuditRunById,
  loadAuditHistory,
  restoreAuditRun,
  saveAuditRunToHistory,
  softDeleteAllAuditHistory,
  softDeleteAuditRun,
} from "@/lib/client/history-storage";
import { downscaleCameraImageIfNeeded, MAX_CLIENT_DOSSIER_BYTES } from "@/lib/client/image-downscale";
import {
  WORKSPACE_GREETINGS,
  allMandatorySlotsCovered,
  computeNextGreetingIdx,
  resolveAuditFdaContext,
  rotateStoredGreetingIdx,
} from "@/lib/client/workspace-helpers";
import { parseLotDossierDeterministic } from "@/lib/extraction/deterministic-parser";
import type { AuditRunResult, ExtractedLotData } from "@/types/audit";

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
}

function buildValidStoredAudit(id = "audit-hist-1", lotId = "=LOT-FORMULA"): AuditRunResult {
  const extracted: ExtractedLotData = {
    ...parseLotDossierDeterministic([]).extracted,
    lotId,
    farmId: "MPEDA-NL-01",
    ephtIssueDate: "2026-11-22",
    harvestDate: "2026-11-30",
    ePhtAgeDays: 8,
    tonnageMt: 4.2,
    labAnalytesUgKg: [
      {
        key: "chloramphenicol",
        name: "Chloramphenicol",
        measuredUgKg: 0,
        explicitlyPrinted: true,
        pageCitation: "Doc 04",
      },
    ],
    extractionSource: "deterministic-parser",
  };
  const comp = evaluateCompliance(extracted);
  const integrity = evaluateIntegrityAndVerdict(extracted, comp);
  return {
    id,
    created_at: "2026-11-25T10:00:00Z",
    updated_at: "2026-11-25T10:00:00Z",
    created_by: "quality-manager",
    updated_by: "quality-manager",
    deleted_at: null,
    lotId: extracted.lotId,
    farmId: extracted.farmId,
    timestamp: "25 Nov 2026",
    countriesSummary: integrity.countriesSummary,
    verdictStatus: integrity.verdictStatus,
    verdictLabel: integrity.verdict,
    tone: integrity.tone,
    header: integrity.header,
    summary: integrity.summary,
    files: ["01.pdf", "02.pdf", "03.pdf", "04.pdf", "05.pdf"],
    extracted,
    integrityAlert: integrity.integrityAlert,
    safeHarvestTimeline: integrity.safeHarvestTimeline,
    steps: [],
    markets: comp.marketCards,
    preventedLossInrCr: integrity.preventedLossInrCr,
  };
}

describe("Client helpers (history-storage, directory-upload, audit-client, image-downscale)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("manages audit history lifecycle (save, load, soft-delete, restore, backup exports, DPDP erasure)", async () => {
    expect(loadAuditHistory()).toEqual([]);
    eraseAllLocalData();

    const ls = createMemoryStorage();
    const ss = createMemoryStorage();
    const clicked: Array<{ href: string; download: string }> = [];
    let lastBlob: Blob | null = null;

    vi.stubGlobal("window", { localStorage: ls, sessionStorage: ss });
    vi.stubGlobal("document", {
      createElement: () => {
        const node = {
          href: "",
          download: "",
          click: () => clicked.push({ href: node.href, download: node.download }),
        };
        return node;
      },
    });
    const origCreateObjectUrl = URL.createObjectURL;
    const origRevokeObjectUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob) => {
      lastBlob = blob;
      return "blob:aquagate-test";
    });
    URL.revokeObjectURL = vi.fn();

    try {
      const a1 = buildValidStoredAudit("run-1", "=FORMULA_LOT");
      const a2 = buildValidStoredAudit("run-2", "LOT-CLEAN-2");
      saveAuditRunToHistory(a1);
      saveAuditRunToHistory(a2);

      expect(loadAuditHistory()).toHaveLength(2);
      expect(getAuditRunById("run-1")?.lotId).toBe("=FORMULA_LOT");

      softDeleteAuditRun("run-1");
      expect(loadAuditHistory()).toHaveLength(1);
      expect(loadAuditHistory({ includeArchived: true })).toHaveLength(2);

      restoreAuditRun("run-1");
      expect(loadAuditHistory()).toHaveLength(2);

      downloadBackupJson(loadAuditHistory());
      expect(clicked.at(-1)?.download).toMatch(/^aquagate_backup_.*\.json$/);

      downloadBackupCsv(loadAuditHistory());
      expect(clicked.at(-1)?.download).toMatch(/^aquagate_backup_.*\.csv$/);
      const csvText = lastBlob ? await (lastBlob as Blob).text() : "";
      expect(csvText).toContain('"\'=FORMULA_LOT"');

      softDeleteAllAuditHistory();
      expect(loadAuditHistory()).toHaveLength(0);

      // Malformed JSON inside storage degrades safely to []
      ls.setItem("aquagate_audit_history_v1", "{bad-json");
      expect(loadAuditHistory()).toEqual([]);

      eraseAllLocalData();
      expect(ls.getItem("aquagate_audit_history_v1")).toBeNull();
    } finally {
      URL.createObjectURL = origCreateObjectUrl;
      URL.revokeObjectURL = origRevokeObjectUrl;
    }
  });

  it("filters supported files and extracts nested folders via DataTransfer API or file fallback", async () => {
    expect(isSupportedAuditFile(new File(["a"], ".DS_Store", { type: "text/plain" }))).toBe(false);
    expect(isSupportedAuditFile(new File(["a"], "Thumbs.db", { type: "text/plain" }))).toBe(false);
    expect(isSupportedAuditFile(new File(["%PDF"], "01.PDF", { type: "application/octet-stream" }))).toBe(
      true
    );
    expect(isSupportedAuditFile(new File(["x"], "scan.jpeg", { type: "image/jpeg" }))).toBe(true);
    expect(isSupportedAuditFile(new File(["x"], "notes.docx", { type: "application/msword" }))).toBe(false);

    const pdfFile = new File(["%PDF"], "01_CAA.pdf", { type: "application/pdf" });
    const junkFile = new File(["junk"], ".hidden", { type: "text/plain" });
    const dirReader = {
      calls: 0,
      readEntries(cb: (entries: unknown[]) => void) {
        if (this.calls++ === 0) {
          cb([
            { isFile: true, isDirectory: false, file: (resolve: (f: File) => void) => resolve(pdfFile) },
            { isFile: true, isDirectory: false, file: (resolve: (f: File) => void) => resolve(junkFile) },
          ]);
        } else {
          cb([]);
        }
      },
    };
    const dtWithEntries = {
      items: [
        {
          webkitGetAsEntry: () => ({
            isFile: false,
            isDirectory: true,
            createReader: () => dirReader,
          }),
        },
      ],
      files: [],
    } as unknown as DataTransfer;

    const extracted = await extractFilesFromDataTransfer(dtWithEntries);
    expect(extracted.map((f) => f.name)).toEqual(["01_CAA.pdf"]);

    const dtFallback = {
      items: [],
      files: [pdfFile, junkFile],
    } as unknown as DataTransfer;
    const fallback = await extractFilesFromDataTransfer(dtFallback);
    expect(fallback.map((f) => f.name)).toEqual(["01_CAA.pdf"]);
  });

  it("downscales >800KB camera images onto canvas and skips small/PDF files safely", async () => {
    const smallImg = new File([new Uint8Array(1024)], "small.png", { type: "image/png" });
    expect(await downscaleCameraImageIfNeeded(smallImg)).toBe(smallImg);

    const bigPdf = new File([new Uint8Array(900 * 1024)], "big.pdf", { type: "application/pdf" });
    expect(await downscaleCameraImageIfNeeded(bigPdf)).toBe(bigPdf);

    const bigPhoto = new File([new Uint8Array(950 * 1024)], "camera_scan.png", { type: "image/png" });
    const closeSpy = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width: 3200, height: 2400, close: closeSpy }))
    );
    vi.stubGlobal("document", {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({ drawImage: vi.fn() }),
        toBlob: (cb: (b: Blob | null) => void) =>
          cb(new Blob([new Uint8Array(120_000)], { type: "image/jpeg" })),
      }),
    });

    const resized = await downscaleCameraImageIfNeeded(bigPhoto);
    expect(resized.name).toBe("camera_scan.jpg");
    expect(resized.type).toBe("image/jpeg");
    expect(resized.size).toBe(120_000);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it("batches /api/classify requests, preserves 1-to-1 slots, enforces 4.2MB client guard, and parses audit responses", async () => {
    const f1 = new File(["a"], "01_CAA.pdf", { type: "application/pdf" });
    const f2 = new File(["b"], "04_Lab.pdf", { type: "application/pdf" });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            results: [
              { fileName: "01_CAA.pdf", docType: "caa_farm_id", confidence: "high", reason: "match" },
              { fileName: "04_Lab.pdf", docType: "mpeda_epht", confidence: "high", reason: "match" },
            ],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ results: [] }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            incompleteDossier: true,
            missingDocs: ["harvest_slip"],
            error: "Need 5 docs",
          }),
          { status: 422 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify(buildValidStoredAudit()), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "Server busy" }), { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);

    const classified = await classifyFilesBatches([f1, f2], () => false);
    expect(classified).toHaveLength(2);

    const items = buildUploadedAdditions([f1, f2], classified ?? [], []);
    expect(items[0]?.docType).toBe("caa_farm_id");
    expect(items[1]?.docType).toBe("mpeda_epht");

    // Aborted before fetching returns null
    expect(await classifyFilesBatches([f1], () => true)).toBeNull();

    // Incomplete 422
    const incOutcome = await submitDossierAuditRequest(items);
    expect(incOutcome.kind).toBe("incomplete");

    // Complete 200
    const completeOutcome = await submitDossierAuditRequest(items);
    expect(completeOutcome.kind).toBe("complete");

    // HTTP 500 error propagates cleanly
    await expect(submitDossierAuditRequest(items)).rejects.toThrow("Server busy");

    // Client >4.2 MB guard throws BEFORE calling fetch
    const firstItem = items.at(0);
    expect(firstItem).toBeDefined();
    if (firstItem) {
      const hugeDoc = {
        ...firstItem,
        file: new File([new Uint8Array(MAX_CLIENT_DOSSIER_BYTES + 100)], "huge.pdf", {
          type: "application/pdf",
        }),
      };
      await expect(submitDossierAuditRequest([hugeDoc])).rejects.toThrow(/4\.2 MB/);
    }
  });

  it("checks 5-slot dossier coverage, rotates stored composer greetings, and falls back to FDA cache", () => {
    const ls = createMemoryStorage();
    const ss = createMemoryStorage();
    vi.stubGlobal("window", { localStorage: ls, sessionStorage: ss });

    expect(rotateStoredGreetingIdx()).toBe(0);
    expect(rotateStoredGreetingIdx()).toBe(1);
    expect(computeNextGreetingIdx(1)).toBe(2 % WORKSPACE_GREETINGS.length);

    vi.stubGlobal("window", {
      sessionStorage: {
        getItem: () => {
          throw new Error("storage blocked");
        },
        setItem: () => {
          throw new Error("storage blocked");
        },
      },
    });
    expect(rotateStoredGreetingIdx()).toBe(0);
    expect(computeNextGreetingIdx(0)).toBe(1);

    const makeItem = (
      docType: "caa_farm_id" | "hatchery_cert" | "input_log" | "mpeda_epht" | "harvest_slip" | "unrecognized"
    ) => ({
      id: docType,
      file: new File(["x"], `${docType}.pdf`, { type: "application/pdf" }),
      name: `${docType}.pdf`,
      kind: "pdf" as const,
      docType,
      rawSlotCandidate: docType,
      confidence: "high" as const,
      classificationReason: "test",
      classificationMethod: "content-keyword-fallback" as const,
    });

    expect(allMandatorySlotsCovered([makeItem("caa_farm_id"), makeItem("unrecognized")])).toBe(false);
    expect(
      allMandatorySlotsCovered([
        makeItem("caa_farm_id"),
        makeItem("hatchery_cert"),
        makeItem("input_log"),
        makeItem("mpeda_epht"),
        makeItem("harvest_slip"),
      ])
    ).toBe(true);

    const fallbackCtx = resolveAuditFdaContext(null);
    expect(fallbackCtx.source).toBe("local-fallback-cache");
    const sampleAudit = buildValidStoredAudit("fda-1", "LOT-FDA-1");
    expect(resolveAuditFdaContext(sampleAudit).activeAlerts.length).toBeGreaterThan(0);
  });
});
