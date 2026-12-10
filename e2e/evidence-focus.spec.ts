import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectNoWcagViolations(page: Page, stateLabel: string) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const finiteAnimations = document
      .getAnimations()
      .filter((a) => Number.isFinite(a.effect?.getComputedTiming().iterations));
    await Promise.allSettled(finiteAnimations.map((a) => a.finished));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(
    results.violations,
    `WCAG 2.2 AA violations during "${stateLabel}": ${JSON.stringify(results.violations, null, 2)}`
  ).toEqual([]);
}

async function runSampleAudit(page: Page, sampleFolder: string) {
  const sampleDir = path.resolve(process.cwd(), "samples", sampleFolder);
  await page.addInitScript(() => {
    window.localStorage.setItem("aquagate_docs_guide_dismissed_v1", "true");
  });
  await page.goto("/audit");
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
  await expect(page.locator("#verdict-heading")).toBeVisible({ timeout: 25000 });
}

test.describe("Checkpoint 2: Interactive Click-to-Evidence & Honest No-Text-Layer Fallback", () => {
  test("lot-01 Verdict & Feed Show evidence switches doc, pulses box, preserves button focus, and clears on Escape", async ({
    page,
  }) => {
    await runSampleAudit(page, "lot-01-blocked-lot-in-2026-0842");

    const showCapBtn = page
      .getByRole("button", { name: /Show evidence for Banned Antibiotic Detected/i })
      .first();
    await expect(showCapBtn).toBeVisible();
    await showCapBtn.focus();
    await showCapBtn.click();

    const theater = page.getByRole("region", { name: /Live Agent Document Inspection Theater/i });
    await expect(theater).toBeVisible({ timeout: 8000 });
    await expect(theater).toContainText("04_MPEDA_ePHT_Lab_Report.pdf");

    const pulsingBox = page.locator(
      '[data-testid="evidence-box"][data-finding-id="4:violation:chloramphenicol"]'
    );
    await expect(pulsingBox).toBeVisible({ timeout: 8000 });
    await expect(pulsingBox).toHaveAttribute("data-pulsing", "true");
    await expect(page.getByTestId("evidence-focus-announcer")).toContainText(
      /Highlighted .*Document 04, page 1/i
    );
    await expect(showCapBtn).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(pulsingBox).toHaveAttribute("data-pulsing", "false");

    // Click "Show evidence" on a Feed row (Doc 01) while theater is open
    const doc01FeedBtn = theater.getByRole("button", { name: /Show evidence for DOC 01/i });
    await doc01FeedBtn.click();
    await expect(theater).toContainText("01_CAA_Farm_ID.pdf");
    await expectNoWcagViolations(page, "Click-to-evidence interactive inspection state");
  });

  test("lot-07 alternate landscape layout supports Show evidence jump and passes wcag22aa", async ({
    page,
  }) => {
    await runSampleAudit(page, "lot-07-alternate-layout-blocked");
    const showCapBtn = page
      .getByRole("button", { name: /Show evidence for Banned Antibiotic Detected/i })
      .first();
    await showCapBtn.click();

    const theater = page.getByRole("region", { name: /Live Agent Document Inspection Theater/i });
    await expect(theater).toContainText("04_MPEDA_ePHT_Lab_Report.pdf");
    await expect(
      page.locator('[data-testid="evidence-box"][data-finding-id="4:violation:chloramphenicol"]')
    ).toBeVisible({
      timeout: 8000,
    });
    await expectNoWcagViolations(page, "lot-07 click-to-evidence interactive state");
  });

  test("lot-06 scanned Doc 04 displays honest no-text-layer banner and zero boxes (live GEMINI_API_KEY only)", async ({
    page,
  }) => {
    test.skip(
      !process.env.RUN_LIVE_OCR_E2E || !process.env.GEMINI_API_KEY,
      "Requires RUN_LIVE_OCR_E2E=1 with live server URL and GEMINI_API_KEY for lot-06 Doc 04"
    );
    await runSampleAudit(page, "lot-06-scanned-lab-report");
    await page
      .getByRole("button", { name: /Show evidence/i })
      .first()
      .click();
    await expect(page.getByTestId("no-text-layer-banner")).toContainText(
      "No vector text layer / exact coordinates unavailable — verify directly on PDF"
    );
    await expect(page.locator('[data-testid="evidence-box"]')).toHaveCount(0);
  });
});
