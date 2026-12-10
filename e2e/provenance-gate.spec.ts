import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectNoWcagViolations(page: Page, label: string) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const finiteAnimations = document
      .getAnimations()
      .filter((a) => Number.isFinite(a.effect?.getComputedTiming().iterations));
    await Promise.allSettled(finiteAnimations.map((a) => a.finished));
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  });
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(
    results.violations,
    `WCAG 2.2 AA violations in "${label}": ${JSON.stringify(results.violations, null, 2)}`
  ).toEqual([]);
}

test.describe("Evidence Provenance & Manual Confirmation Gate", () => {
  test("lot-01 shows Evidence & extraction confidence table and View in document jumps to Doc 04", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.addInitScript(() => {
      window.localStorage.setItem("aquagate_docs_guide_dismissed_v1", "true");
    });

    await page.goto("/audit");
    const sampleDir = path.resolve(process.cwd(), "samples/lot-01-blocked-lot-in-2026-0842");
    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles([
        path.join(sampleDir, "01_CAA_Farm_ID.pdf"),
        path.join(sampleDir, "02_Hatchery_Seed_Cert.pdf"),
        path.join(sampleDir, "03_Farm_Input_Medicine_Log.pdf"),
        path.join(sampleDir, "04_MPEDA_ePHT_Lab_Report.pdf"),
        path.join(sampleDir, "05_Harvest_Batch_Slip.pdf"),
      ]);

    await expect(page.getByText(/5 of 5 mandatory records verified/i)).toBeVisible({ timeout: 10000 });
    await page.getByRole("button", { name: /Run Audit/i }).click();

    const verdictHeading = page.locator("#verdict-heading");
    await expect(verdictHeading).toBeVisible({ timeout: 25000 });

    const toggleBtn = page.getByRole("button", { name: /Evidence and extraction confidence/i });
    await expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
    await expect(toggleBtn).toContainText(/verified by two independent methods|deterministic only/i);

    await toggleBtn.click();
    await expect(toggleBtn).toHaveAttribute("aria-expanded", "true");
    await expectNoWcagViolations(page, "Expanded evidence provenance table");

    const capRow = page.locator("tr", { hasText: "Chloramphenicol residue" });
    await capRow.getByRole("button", { name: /View in document/i }).click();

    const theater = page.getByRole("region", { name: /Live Agent Document Inspection Theater/i });
    await expect(theater).toBeVisible({ timeout: 8000 });
    await expect(theater).toContainText("04_MPEDA_ePHT_Lab_Report.pdf");
    await expectNoWcagViolations(page, "Live inspector focused on Doc 04 provenance row");
  });

  test("CONFLICT provenance triggers PROVISIONAL gate, disables certificate download until checked, and passes wcag22aa", async ({
    page,
  }) => {
    const seededId = "seeded-conflict-report-01";
    await page.addInitScript((recordId: string) => {
      const seededRecord = {
        id: recordId,
        created_at: "2026-12-06T10:00:00.000Z",
        updated_at: "2026-12-06T10:00:00.000Z",
        created_by: "quality-manager",
        updated_by: "quality-manager",
        deleted_at: null,
        lotId: "LOT-IN-2026-CONF",
        farmId: "MPEDA-AP-NLR-09214",
        timestamp: "06 Dec 2026 · 15:30 IST",
        countriesSummary: "0/4 Markets Eligible",
        verdictStatus: "Blocked",
        verdictLabel: "EXPORT BLOCKED",
        tone: "crimson",
        header: "EXPORT BLOCKED — Chloramphenicol Detected",
        summary: "Banned CAA substance detected in Doc 04 lab report.",
        files: [
          "01_CAA_Farm_ID.pdf",
          "02_Hatchery_Seed_Cert.pdf",
          "03_Farm_Input_Medicine_Log.pdf",
          "04_MPEDA_ePHT_Lab_Report.pdf",
          "05_Harvest_Batch_Slip.pdf",
        ],
        extracted: {
          lotId: "LOT-IN-2026-CONF",
          farmId: "MPEDA-AP-NLR-09214",
          pondNumber: "P-04",
          species: "Litopenaeus vannamei",
          gpsCoordinates: "14.4426 N, 80.1512 E",
          hatchery: "Coastal Pearl SHAPHARI Hatchery",
          stockingDate: "2026-08-05",
          inputsUsed: [],
          inputsAndDates: [],
          labAnalytesUgKg: [
            {
              key: "chloramphenicol",
              name: "Chloramphenicol",
              measuredUgKg: 0.22,
              explicitlyPrinted: true,
              pageCitation: "04_MPEDA_ePHT_Lab_Report.pdf",
            },
          ],
          ephtIssueDate: "2026-11-22",
          ePhtAgeDays: 8,
          samplingLeadDays: 10,
          harvestDate: "2026-11-30",
          tonnageMt: 4.85,
          documentClaims: [],
          pageCitations: [],
          extractionSource: "gemini-2.5-flash+deterministic",
        },
        steps: [
          {
            id: "agent-1",
            agent: "Agent 1",
            detail: "Extracted dossier",
            status: "warning",
            toolName: "extract",
            toolInput: {},
            toolOutput: {},
          },
        ],
        markets: [],
        preventedLossInrCr: 1.14,
        provenance: [
          {
            fieldKey: "doc04.chloramphenicol.valueUgKg",
            label: "Chloramphenicol residue",
            docSlot: 4,
            docName: "04_MPEDA_ePHT_Lab_Report.pdf",
            value: "0.22 ug/kg (LC-MS/MS)",
            rawSnippet: "Chloramphenicol (LC-MS/MS): 0.22 ug/kg",
            page: 1,
            source: "text-layer",
            agreement: "CONFLICT",
            decidesVerdict: true,
          },
        ],
      };
      window.localStorage.setItem("aquagate_audit_history_v1", JSON.stringify([seededRecord]));
      window.localStorage.setItem("aquagate_docs_guide_dismissed_v1", "true");
    }, seededId);

    await page.goto("/history");
    await expect(page.getByText("LOT-IN-2026-CONF")).toBeVisible();
    await page
      .getByRole("link", { name: /View Report/i })
      .first()
      .click();
    await page.waitForURL(`**/audit?reportId=${seededId}`);

    await expect(page.getByText(/PROVISIONAL/i)).toBeVisible();
    await expect(page.getByText(/Manual verification required: 1 value\(s\)/i)).toBeVisible();
    const certBtn = page.getByRole("button", { name: /Download Final PDF Report/i });
    await expect(certBtn).toBeDisabled();
    await expect(certBtn).toHaveAttribute("aria-disabled", "true");
    await expectNoWcagViolations(page, "Provisional gate active with CONFLICT provenance");

    await page
      .getByRole("checkbox", { name: /I visually confirmed this value in the source document/i })
      .check();
    await expect(certBtn).toBeEnabled();
    await expectNoWcagViolations(page, "Provisional gate unlocked after QA confirmation");

    const [download] = await Promise.all([page.waitForEvent("download"), certBtn.click()]);
    expect(download.suggestedFilename()).toBe("AquaGate_LOT-IN-2026-CONF_Compliance_Certificate.pdf");
  });

  test("lot-06 scanned lab report triggers PROVISIONAL OCR gate (live GEMINI_API_KEY only)", async ({
    page,
  }) => {
    test.skip(
      !process.env.GEMINI_API_KEY || !process.env.BASE_URL,
      "Requires live server URL and GEMINI_API_KEY (local Playwright webServer intentionally clears GEMINI_API_KEY)"
    );
    await page.addInitScript(() => {
      window.localStorage.setItem("aquagate_docs_guide_dismissed_v1", "true");
    });
    await page.goto("/audit");
    const sampleDir = path.resolve(process.cwd(), "samples/lot-06-scanned-lab-report");
    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles([
        path.join(sampleDir, "01_CAA_Farm_ID.pdf"),
        path.join(sampleDir, "02_Hatchery_Seed_Cert.pdf"),
        path.join(sampleDir, "03_Farm_Input_Medicine_Log.pdf"),
        path.join(sampleDir, "04_MPEDA_ePHT_Lab_Report.pdf"),
        path.join(sampleDir, "05_Harvest_Batch_Slip.pdf"),
      ]);
    await expect(page.getByText(/5 of 5 mandatory records verified/i)).toBeVisible({ timeout: 10000 });
    await page.getByRole("button", { name: /Run Audit/i }).click();
    await expect(page.getByText(/PROVISIONAL/i)).toBeVisible({ timeout: 30000 });
  });
});
