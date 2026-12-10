import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectNoWcagViolations(page: Page, stateLabel: string, waitAnimations = false) {
  if (waitAnimations) {
    await page.evaluate(async () => {
      await document.fonts.ready;
      const finiteAnimations = document
        .getAnimations()
        .filter((a) => Number.isFinite(a.effect?.getComputedTiming().iterations));
      await Promise.allSettled(finiteAnimations.map((a) => a.finished));
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
    });
  }
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(
    results.violations,
    `WCAG 2.2 AA violations during "${stateLabel}": ${JSON.stringify(results.violations, null, 2)}`
  ).toEqual([]);
}

function readSampleDoc04Bytes(sampleFolder: string): Buffer {
  if (sampleFolder === "lot-01-blocked-lot-in-2026-0842") {
    return fs.readFileSync("samples/lot-01-blocked-lot-in-2026-0842/04_MPEDA_ePHT_Lab_Report.pdf");
  }
  return fs.readFileSync("samples/lot-07-alternate-layout-blocked/04_MPEDA_ePHT_Lab_Report.pdf");
}

async function computeExpectedValueCenterPx(params: {
  page: Page;
  sampleFolder: string;
  targetSubstr: string;
  canvasWidth: number;
}): Promise<{ x: number; y: number }> {
  const bytes = readSampleDoc04Bytes(params.sampleFolder);
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  const pdfDoc = await loadingTask.promise;
  const pdfPage = await pdfDoc.getPage(1);
  const baseVp = pdfPage.getViewport({ scale: 1 });
  const scale = params.canvasWidth / baseVp.width;
  const vp = pdfPage.getViewport({ scale });
  const tc = await pdfPage.getTextContent({ includeMarkedContent: false });
  const matchedItem = tc.items.find((it) => "str" in it && it.str.includes(params.targetSubstr));
  if (!matchedItem || !("str" in matchedItem)) {
    throw new Error(`Expected substring "${params.targetSubstr}" not found in ${params.sampleFolder}`);
  }
  const matched = {
    str: matchedItem.str,
    transform: matchedItem.transform as number[],
    width: matchedItem.width,
    height: matchedItem.height,
    fontName: matchedItem.fontName,
  };
  const styleEntry = Object.entries(tc.styles).find(([k]) => k === matched.fontName)?.[1];
  const fontFamily = styleEntry?.fontFamily ?? "sans-serif";
  const fontH =
    matched.height > 0 ? matched.height : Math.hypot(matched.transform[2] ?? 0, matched.transform[3] ?? 10);
  const idx = matched.str.indexOf(params.targetSubstr);
  const ptLeft = vp.convertToViewportPoint(matched.transform[4] ?? 0, matched.transform[5] ?? 0);
  const ptTop = vp.convertToViewportPoint(
    matched.transform[4] ?? 0,
    (matched.transform[5] ?? 0) + fontH * 0.7
  );
  await loadingTask.destroy();

  const ratios = await params.page.evaluate(
    ({ str, startIdx, len, family, sizePx }) => {
      const c = document.createElement("canvas");
      const ctx = c.getContext("2d");
      if (!ctx) return { r0: startIdx / str.length, r1: (startIdx + len) / str.length };
      ctx.font = `${sizePx}px ${family}`;
      const fullW = ctx.measureText(str).width;
      if (fullW <= 0) return { r0: startIdx / str.length, r1: (startIdx + len) / str.length };
      const preW = ctx.measureText(str.slice(0, startIdx)).width;
      const endW = ctx.measureText(str.slice(0, startIdx + len)).width;
      return { r0: preW / fullW, r1: endW / fullW };
    },
    {
      str: matched.str,
      startIdx: idx,
      len: params.targetSubstr.length,
      family: fontFamily,
      sizePx: Math.max(8, fontH * scale),
    }
  );

  const itemW = matched.width * scale;
  return {
    x: (ptLeft[0] ?? 0) + ((ratios.r0 + ratios.r1) / 2) * itemW,
    y: ((ptLeft[1] ?? 0) + (ptTop[1] ?? 0)) / 2,
  };
}

async function verifyScanBehaviorForLot(page: Page, sampleFolder: string) {
  const sampleDir = path.resolve(process.cwd(), "samples", sampleFolder);
  await page.goto("/audit");
  const guideModal = page.getByRole("dialog");
  await guideModal.waitFor({ state: "visible", timeout: 4000 }).catch(() => {});
  if (await guideModal.isVisible().catch(() => false)) {
    await page.keyboard.press("Escape");
    await expect(guideModal).toBeHidden();
  }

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
  await expect(page.getByRole("region", { name: /Live Agent Document Inspection Theater/i })).toBeVisible({
    timeout: 10000,
  });
  const initialRevealed = await page.locator('[data-testid="evidence-box"][data-revealed="true"]').count();
  expect(initialRevealed).toBe(0);

  let checkedAxeDuringScan = false;
  let doc04CenterError: number | null = null;
  const maxByDoc = new Map<string, number>();

  for (let tick = 0; tick < 450; tick += 1) {
    if (
      await page
        .locator("#verdict-heading")
        .isVisible()
        .catch(() => false)
    ) {
      break;
    }

    const frame = await page.evaluate(() => {
      const canvas = document.querySelector('canvas[aria-label*="Rendered PDF canvas"]');
      if (!canvas) return null;
      const canvasLabel = canvas.getAttribute("aria-label") ?? "";
      const cRect = canvas.getBoundingClientRect();
      if (cRect.width === 0 || cRect.height === 0) return null;

      const beam = document.querySelector('[data-testid="scan-beam"]');
      const beamOpacity = beam ? Number(getComputedStyle(beam).opacity) : 0;
      const beamRect = beam ? beam.getBoundingClientRect() : null;
      const beamY = beamRect ? beamRect.top - cRect.top : null;

      const revealed = Array.from(
        document.querySelectorAll('[data-testid="evidence-box"][data-revealed="true"]')
      ).map((el) => {
        const r = el.getBoundingClientRect();
        return {
          findingId: el.getAttribute("data-finding-id") ?? "",
          dataTop: Number(el.getAttribute("data-top") ?? "0"),
          domTop: r.top - cRect.top,
          centerX: r.left - cRect.left + r.width / 2,
          centerY: r.top - cRect.top + r.height / 2,
        };
      });

      return {
        canvasLabel,
        canvasWidth: cRect.width,
        canvasHeight: cRect.height,
        beamOpacity,
        beamY,
        revealed,
      };
    });

    if (frame && frame.beamOpacity > 0.5 && frame.beamY !== null) {
      const prevMax = maxByDoc.get(frame.canvasLabel) ?? 0;
      expect(frame.revealed.length).toBeGreaterThanOrEqual(prevMax);
      maxByDoc.set(frame.canvasLabel, frame.revealed.length);

      for (const box of frame.revealed) {
        expect(
          box.dataTop,
          `Premature box ${box.findingId} on ${frame.canvasLabel}: dataTop=${box.dataTop} > beamY=${frame.beamY}`
        ).toBeLessThanOrEqual(frame.beamY + 2);
        expect(
          box.domTop,
          `Premature DOM box ${box.findingId} on ${frame.canvasLabel}: domTop=${box.domTop} > beamY=${frame.beamY}`
        ).toBeLessThanOrEqual(frame.beamY + 2);
      }

      if (!checkedAxeDuringScan && frame.revealed.length > 0) {
        await expectNoWcagViolations(page, `Scanning ${sampleFolder}`);
        checkedAxeDuringScan = true;
      }

      const capBox = frame.revealed.find((b) => b.findingId === "4:violation:chloramphenicol");
      if (capBox && doc04CenterError === null && frame.canvasLabel.includes("04_MPEDA")) {
        const expected = await computeExpectedValueCenterPx({
          page,
          sampleFolder,
          targetSubstr: "0.22",
          canvasWidth: frame.canvasWidth,
        });
        doc04CenterError = Math.hypot(capBox.centerX - expected.x, capBox.centerY - expected.y);
      }
    }

    await page.waitForTimeout(50);
  }

  await expect(page.locator("#verdict-heading")).toBeVisible({ timeout: 25000 });
  await expect(page.locator("#verdict-heading")).toContainText(/EXPORT BLOCKED/i);
  expect(doc04CenterError).not.toBeNull();
  expect(doc04CenterError!).toBeLessThanOrEqual(4.0);
  await expectNoWcagViolations(page, `Verdict settled ${sampleFolder}`, true);
}

test.describe("Live Inspection Theater Coordinate Accuracy & Beam Sync", () => {
  test("lot-01 reveals zero boxes ahead of beam and aligns Chloramphenicol <= 4px", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    await verifyScanBehaviorForLot(page, "lot-01-blocked-lot-in-2026-0842");
    expect(errors).toEqual([]);
  });

  test("lot-07 alternate landscape + rotated layout reveals strictly behind beam and aligns <= 4px", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    await verifyScanBehaviorForLot(page, "lot-07-alternate-layout-blocked");
    expect(errors).toEqual([]);
  });
});
