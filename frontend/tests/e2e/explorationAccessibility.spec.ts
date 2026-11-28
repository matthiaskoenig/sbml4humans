import { expect, test } from "@playwright/test";

test.use({
  launchOptions: {
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});

const MODEL = "/examples/BIOMD0000000012";
const PX = "BIOMD0000000012/Species:PX";

test("contextual help opens by keyboard and restores focus without intercepting search", async ({
  page,
}) => {
  await page.goto(MODEL);
  const search = page.getByTestId("search-input");
  await expect(search).toBeFocused();
  await page.keyboard.type("?");
  await expect(search).toHaveValue("?");
  const dialog = page.getByTestId("exploration-help-dialog");
  await expect(dialog).toBeHidden();
  await search.fill("");
  const trigger = page.getByTestId("exploration-help");
  await trigger.focus();
  await page.keyboard.press("?");
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("exploration-help-close")).toBeFocused();
  await expect(dialog).toContainText("compartment:");
  await expect(dialog.getByRole("heading", { name: "Keyboard", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  const bounds = (await trigger.boundingBox())!;
  expect(bounds.width).toBeGreaterThanOrEqual(24);
  expect(bounds.height).toBeGreaterThanOrEqual(24);
});

test("text size scales attributes and table rows and survives reload", async ({ page }) => {
  await page.goto(`${MODEL}?pk=${encodeURIComponent(PX)}`);
  await expect(page.getByTestId("inspector-id")).toHaveText("PX");
  await page.getByTestId("exploration-help").click();
  await page.getByTestId("exploration-text-scale").selectOption("125");
  await expect(page.locator("html")).toHaveAttribute("data-text-scale", "125");
  await expect(page.locator("html")).toHaveCSS("font-size", "20px");
  await page.getByTestId("exploration-help-close").click();
  const attributes = page.getByTestId("attributes-column").getByTestId("attribute-row").first();
  await expect(attributes).toHaveCSS("font-size", "16.25px");
  const row = page.getByTestId("workspace-tables").locator(`tr[data-pk="${PX}"]`);
  await expect(row).toBeVisible();
  expect((await row.boundingBox())!.height).toBeCloseTo(35, 0);
  await page.reload();
  await expect(page.getByTestId("inspector-id")).toHaveText("PX");
  await expect(page.locator("html")).toHaveCSS("font-size", "20px");
  await page.getByTestId("exploration-help").click();
  await expect(page.getByTestId("exploration-text-scale")).toHaveValue("125");
  await page.getByTestId("exploration-text-scale").selectOption("100");
  await expect(page.locator("html")).toHaveCSS("font-size", "16px");
  await page.keyboard.press("Escape");
  expect((await row.boundingBox())!.height).toBeCloseTo(28, 0);
});

test("large text and exploration help fit a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 851 });
  await page.goto(MODEL);
  await expect(page.getByTestId("search-input")).toBeVisible();
  await page.getByTestId("exploration-help").click();
  await page.getByTestId("exploration-text-scale").selectOption("125");
  const dialog = page.getByTestId("exploration-help-dialog");
  for (const width of [393, 360, 320]) {
    await page.setViewportSize({ width, height: 851 });
    const bounds = (await dialog.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    expect(
      await dialog
        .locator("dl, dd, p")
        .evaluateAll((elements) =>
          elements.every((element) => element.scrollWidth <= element.clientWidth + 1),
        ),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 393, height: 851 });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(
    await page
      .getByTestId("app-bar")
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
});

test("scoped exploration fits phone and tablet widths at large text size", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("sbml4humans.text-scale", "125"));
  for (const width of [360, 800]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${MODEL}?q=type%3Aspecies&filter=1`);
    await expect(page.getByTestId("report-page")).toBeVisible();
    await expect(page.locator("html")).toHaveCSS("font-size", "20px");
    expect(
      await page
        .locator("html")
        .evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
    ).toBe(true);
    expect(
      await page
        .getByTestId("app-bar")
        .evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
    ).toBe(true);
    const switcher = page.getByTestId("view-switch");
    if (await switcher.isVisible()) {
      const bounds = (await switcher.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    }
  }
});
