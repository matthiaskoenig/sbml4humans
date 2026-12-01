import type { Page } from "@playwright/test";

import { expect, test } from "./test";

async function openReport(page: Page) {
  await page.goto("/#/examples/BIOMD0000000012");
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 1", { timeout: 60_000 });
}

test("zooms each panel independently and preserves zoom in a detached window", async ({ page }) => {
  await openReport(page);
  const equations = page.getByTestId("workspace-panel-equations");
  const heading = equations.locator(":scope > header");
  const initialHeadingHeight = (await heading.boundingBox())!.height;
  const row = equations.getByTestId("equation-row").first();
  const initialRowHeight = (await row.boundingBox())!.height;
  await page.getByTestId("workspace-zoom-equations").click();
  const plus = page.getByRole("button", { name: "Zoom in Equations", exact: true });
  for (let i = 0; i < 5; i++) await plus.click();
  await expect(page.getByTestId("workspace-zoom-equations")).toHaveAttribute(
    "aria-label",
    "Equations zoom, 150%",
  );
  await expect(page.getByTestId("workspace-zoom-tables")).toHaveAttribute(
    "aria-label",
    "Tables zoom, 100%",
  );
  await expect
    .poll(async () => (await row.boundingBox())!.height)
    .toBeGreaterThan(initialRowHeight * 1.4);
  expect((await heading.boundingBox())!.height).toBe(initialHeadingHeight);
  await page.keyboard.press("Escape");
  const opened = page.waitForEvent("popup");
  await page.getByTestId("workspace-popout-equations").click();
  const popup = await opened;
  await expect(popup.getByTestId("workspace-zoom-equations")).toHaveAttribute(
    "aria-label",
    "Equations zoom, 150%",
  );
  await popup
    .locator("#workspace-panel-equations-body")
    .dispatchEvent("wheel", { deltaY: 100, ctrlKey: true });
  await expect(popup.getByTestId("workspace-zoom-equations")).toHaveAttribute(
    "aria-label",
    "Equations zoom, 140%",
  );
  await popup.close();
  await expect(page.getByTestId("workspace-zoom-equations")).toHaveAttribute(
    "aria-label",
    "Equations zoom, 140%",
  );
  await page.reload();
  await expect(page.getByTestId("workspace-zoom-equations")).toHaveAttribute(
    "aria-label",
    "Equations zoom, 140%",
  );
  await page.locator("#workspace-panel-equations-body").focus();
  await page.keyboard.press("Control+0");
  await expect(page.getByTestId("workspace-zoom-equations")).toHaveAttribute(
    "aria-label",
    "Equations zoom, 100%",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1600);
});

test("keeps the scaled simulation plot sharp and pointer seeking aligned", async ({ page }) => {
  await openReport(page);
  await page.getByTestId("workspace-zoom-simulation").click();
  const plus = page.getByRole("button", { name: "Zoom in Simulation", exact: true });
  for (let i = 0; i < 5; i++) await plus.click();
  await page.keyboard.press("Escape");
  const canvas = page.getByTestId("simulation-plot").locator("canvas");
  await canvas.scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      canvas.evaluate((element) => (element as HTMLCanvasElement).width / element.clientWidth),
    )
    .toBeGreaterThan(1.4);
  const box = (await canvas.boundingBox())!;
  const x = box.x + box.width * 0.6;
  await page.mouse.click(x, box.y + box.height * 0.45);
  const cursor = page.getByTestId("simulation-plot").locator(".plot-cursor");
  await expect.poll(async () => Math.abs((await cursor.boundingBox())!.x - x)).toBeLessThan(20);
  await page.getByTestId("simulation-info").click();
  const info = page.getByTestId("simulation-info-popover");
  await expect(info).toBeVisible();
  const bounds = (await info.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(1600);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(1000);
});
