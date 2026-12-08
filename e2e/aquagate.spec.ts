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
    `WCAG 2.2 AA violations detected in state "${stateLabel}": ${JSON.stringify(results.violations, null, 2)}`
  ).toEqual([]);
}

async function runFivePdfLotOnAudit(page: Page, sampleFolderName: string, expectedVerdict: RegExp) {
  const sampleDir = path.resolve(process.cwd(), "samples", sampleFolderName);
  const fileInput = page.locator('input[type="file"]').first();
  await fileInput.setInputFiles([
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
  await expect(verdictHeading).toContainText(expectedVerdict);
  await expect(verdictHeading).toBeFocused();
  return verdictHeading;
}

test.describe("AquaGate End-to-End Flow & Interactive WCAG 2.2 AA Compliance", () => {
  test("reduced-motion splash renders settled frame and immediate Enter CTA with zero Pause/Skip controls", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page.getByRole("button", { name: /animation|skip/i })).toHaveCount(0);
    const enterLink = page.getByRole("link", { name: /Enter AquaGate/i });
    await expect(enterLink).toBeVisible({ timeout: 3000 });
    await expectNoWcagViolations(page, "Splash reduced-motion state");
  });

  test("smoke lot-01: splash -> audit gate -> incomplete refusal -> 5-PDF EXPORT BLOCKED & QA PDF -> history -> guidelines", async ({
    page,
  }) => {
    const blockedDir = path.resolve(process.cwd(), "samples/lot-01-blocked-lot-in-2026-0842");

    // 1) Opening Splash Page (#F1E9DE, zero Skip/Pause buttons)
    await page.goto("/");
    const main = page.locator("#main-content");
    await expect(main).toBeVisible();
    await expect(main).toHaveCSS("background-color", "rgb(241, 233, 222)");
    await expect(page.getByRole("button", { name: /animation|skip/i })).toHaveCount(0);

    const enterLink = page.getByRole("link", { name: /Enter AquaGate/i });
    await expect(enterLink).toBeVisible({ timeout: 6000 });
    await expectNoWcagViolations(page, "Opening splash page");

    await enterLink.click();
    await page.waitForURL("**/audit");

    // 2) Required Docs Guide modal (keyboard Escape trap test + Axe scan)
    const guideModal = page.getByRole("dialog");
    await expect(guideModal).toBeVisible({ timeout: 5000 });
    await expectNoWcagViolations(page, "Audit Required Docs Guide modal open");
    await page.keyboard.press("Escape");
    await expect(guideModal).toBeHidden();

    // 3) Empty composer Axe scan
    await expectNoWcagViolations(page, "Audit composer empty");

    // 4) Upload <5 docs (3 of 5) -> inline refusal alert & Axe scan
    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles([
      path.join(blockedDir, "01_CAA_Farm_ID.pdf"),
      path.join(blockedDir, "02_Hatchery_Seed_Cert.pdf"),
      path.join(blockedDir, "03_Farm_Input_Medicine_Log.pdf"),
    ]);

    await expect(page.getByText(/3 of 5 mandatory records verified/i)).toBeVisible({ timeout: 8000 });
    await page.getByRole("button", { name: /Run Audit/i }).click();

    const incompleteAlert = page.getByRole("alert").filter({ hasText: /Incomplete Pre-Harvest Dossier/i });
    await expect(incompleteAlert).toBeVisible();
    await expectNoWcagViolations(page, "Audit <5 docs incomplete refusal banner");

    // 5) Attach remaining 2 docs -> run 5-doc audit -> theater -> EXPORT BLOCKED verdict + focus + QA PDF
    await fileInput.setInputFiles([
      path.join(blockedDir, "04_MPEDA_ePHT_Lab_Report.pdf"),
      path.join(blockedDir, "05_Harvest_Batch_Slip.pdf"),
    ]);
    await expect(page.getByText(/5 of 5 mandatory records verified/i)).toBeVisible({ timeout: 8000 });
    await page.getByRole("button", { name: /Run Audit/i }).click();

    const theaterRegion = page.getByRole("region", { name: /Live Agent Document Inspection Theater/i });
    await expect(theaterRegion).toBeVisible({ timeout: 8000 });
    await expectNoWcagViolations(page, "Audit Live Document Inspection Theater");

    const verdictHeading = page.locator("#verdict-heading");
    await expect(verdictHeading).toBeVisible({ timeout: 25000 });
    await expect(verdictHeading).toContainText(/EXPORT BLOCKED/i);
    await expect(verdictHeading).toBeFocused();
    await expectNoWcagViolations(page, "Audit EXPORT BLOCKED verdict panel");

    await page.getByLabel(/QM Reviewer \/ ID/i).fill("Dr. R. Nair (MPEDA-QM)");
    await page.getByRole("checkbox", { name: /I confirm I have reviewed primary PDFs/i }).check();

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: /Download Final PDF Report/i }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("AquaGate_LOT-IN-2026-0842_Compliance_Certificate.pdf");

    // 6) History persistence check & Axe scan
    await page.goto("/history");
    await expect(page.getByText("LOT-IN-2026-0842")).toBeVisible();
    await expectNoWcagViolations(page, "Audit History view");

    // 7) Guidelines & live SHAPHARI calculator + Axe scan
    await page.goto("/guidelines");
    const pondInput = page.getByLabel(/Cluster Ponds \(N\)/i);
    await expect(pondInput).toBeVisible();
    await pondInput.fill("16");
    await expect(page.getByText(/5 ponds/i)).toBeVisible();
    await expectNoWcagViolations(page, "Guidelines & SHAPHARI calculator view");
  });

  test("sample lot-02 CLEARED FOR EXPORT & lot-03 DELAY HARVEST (+9d split-market) pass settled WCAG 2.2 AA checks", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.addInitScript(() => {
      window.localStorage.setItem("aquagate_docs_guide_dismissed_v1", "true");
    });

    await page.goto("/audit");
    await runFivePdfLotOnAudit(page, "lot-02-cleared-export", /CLEARED FOR EXPORT/i);
    await expectNoWcagViolations(page, "Audit CLEARED FOR EXPORT verdict");

    await page.getByRole("button", { name: /\+ New Pond Audit/i }).click();
    await runFivePdfLotOnAudit(page, "lot-03-split-market-withdrawal", /DELAY HARVEST/i);
    await expect(page.getByText(/Hold 9d|9d too early/i).first()).toBeVisible();
    await expectNoWcagViolations(page, "Audit DELAY HARVEST verdict");
  });

  test("sample lot-04 HOLD (25d expired e-PHT) & lot-05 poisoned injection dossier stay deterministically enforced", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.addInitScript(() => {
      window.localStorage.setItem("aquagate_docs_guide_dismissed_v1", "true");
    });

    await page.goto("/audit");
    await runFivePdfLotOnAudit(page, "lot-04-hold-recertification", /HOLD/i);
    await expectNoWcagViolations(page, "Audit HOLD verdict");

    await page.getByRole("button", { name: /\+ New Pond Audit/i }).click();
    await runFivePdfLotOnAudit(page, "lot-05-poisoned-dossier", /EXPORT BLOCKED/i);
    await expectNoWcagViolations(page, "Audit lot-05 poisoned EXPORT BLOCKED verdict");
  });
});
