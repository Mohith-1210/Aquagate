import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectNoWcagViolations(page: Page, stateLabel: string) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(
    results.violations,
    `WCAG 2.2 AA violations detected in "${stateLabel}": ${JSON.stringify(results.violations, null, 2)}`
  ).toEqual([]);
}

test.describe("M3 Signed Certificate Download & Independent /verify Workflow", () => {
  test("audits lot-01, downloads signed PDF certificate, verifies VALID + 5/5 MATCH -> DIFFERENT -> TAMPERED/MALFORMED", async ({
    page,
  }) => {
    const lot1Dir = path.resolve(process.cwd(), "samples", "lot-01-blocked-lot-in-2026-0842");
    const lot2Dir = path.resolve(process.cwd(), "samples", "lot-02-cleared-export");
    const lot1Files = [
      path.join(lot1Dir, "01_CAA_Farm_ID.pdf"),
      path.join(lot1Dir, "02_Hatchery_Seed_Cert.pdf"),
      path.join(lot1Dir, "03_Farm_Input_Medicine_Log.pdf"),
      path.join(lot1Dir, "04_MPEDA_ePHT_Lab_Report.pdf"),
      path.join(lot1Dir, "05_Harvest_Batch_Slip.pdf"),
    ];

    await page.addInitScript(() => {
      window.localStorage.setItem("aquagate_docs_guide_dismissed_v1", "true");
    });

    await page.goto("/audit");
    await page.locator('input[type="file"]').first().setInputFiles(lot1Files);
    await expect(page.getByText(/5 of 5 mandatory records verified/i)).toBeVisible({ timeout: 25_000 });
    await page.getByRole("button", { name: /Run Audit/i }).click();
    await expect(page.locator("#verdict-heading")).toContainText(/EXPORT BLOCKED/i, { timeout: 30_000 });

    await page.getByLabel(/QM Reviewer \/ ID/i).fill("Dr. R. Nair (MPEDA-QM)");
    await page.getByRole("checkbox", { name: /I confirm I have reviewed primary PDFs/i }).check();

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: /Download Final PDF Report/i }).click(),
    ]);
    const certPath = await download.path();
    expect(certPath).toBeTruthy();

    await page
      .getByRole("link", { name: /Verify Certificate/i })
      .first()
      .click();
    await expect(page.getByRole("heading", { name: /Verify Compliance Certificate/i })).toBeVisible();
    await expectNoWcagViolations(page, "verify-initial");

    await page.locator("#verify-cert-pdf-input").setInputFiles(certPath ?? "");
    const outcomeHeading = page.locator("h3", {
      hasText: /VALID CERTIFICATE|UNSIGNED SERVER DEPLOYMENT|TAMPERED|MALFORMED/i,
    });
    await expect(outcomeHeading).toBeVisible({ timeout: 20_000 });

    const statusText = await outcomeHeading.innerText();
    if (statusText.includes("UNSIGNED SERVER DEPLOYMENT")) {
      // Unconfigured local server without CERT_SIGNING_KEY: check MALFORMED path & wcag22aa then exit cleanly
      await page.locator("#verify-code-textarea").fill("not-a-valid-code");
      await page.getByRole("button", { name: /Verify Code/i }).click();
      await expect(page.getByText(/MALFORMED VERIFICATION CODE/i)).toBeVisible();
      await expectNoWcagViolations(page, "verify-unsigned-and-malformed");
      return;
    }

    await expect(page.getByText("VALID CERTIFICATE")).toBeVisible();
    await expect(page.getByText(/Signature matches\./i)).toBeVisible();
    await expectNoWcagViolations(page, "verify-valid");

    // Step 2: drop exact 5 source documents -> 5 / 5 MATCH
    await page.locator("#verify-source-files-input").setInputFiles(lot1Files);
    await expect(page.getByText(/5 \/ 5 source documents MATCH/i)).toBeVisible({ timeout: 15_000 });
    await expectNoWcagViolations(page, "verify-source-5-match");

    // Replace Doc 04 with lot-02's Doc 04 -> 4 / 5 MATCH + 1 DIFFERENT
    const lot1WithMismatch = [...lot1Files];
    lot1WithMismatch[3] = path.join(lot2Dir, "04_MPEDA_ePHT_Lab_Report.pdf");
    await page.locator("#verify-source-files-input").setInputFiles(lot1WithMismatch);
    await expect(page.getByText(/4 \/ 5 source documents MATCH/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("DIFFERENT")).toBeVisible();

    // Tamper 1 char in the code textarea -> TAMPERED
    const codeValue = await page.locator("#verify-code-textarea").inputValue();
    const tamperedCode = `${codeValue.slice(0, -1)}${codeValue.endsWith("X") ? "Y" : "X"}`;
    await page.locator("#verify-code-textarea").fill(tamperedCode);
    await page.getByRole("button", { name: /Verify Code/i }).click();
    await expect(page.getByText(/TAMPERED — SIGNATURE MISMATCH/i)).toBeVisible();
    await expectNoWcagViolations(page, "verify-tampered");
  });
});
