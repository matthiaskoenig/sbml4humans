import { expect, test } from "@playwright/test";

import { expectReport, REPRESSILATOR_FILE } from "./helpers";

test("a local file is sent for validation only when the reader asks", async ({ page }) => {
  let validations = 0;
  await page.route("**/api/validation/file", (route) => {
    validations++;
    return route.fulfill({
      status: 503,
      json: { errors: ["Server busy"], warnings: [], info: {}, skipped: "busy" },
    });
  });
  await page.goto("/");
  await page.getByTestId("file-input").setInputFiles(REPRESSILATOR_FILE);
  await expectReport(page);
  await expect(page.getByTestId("validation-not-requested")).toBeVisible({ timeout: 2000 });
  await expect(page.getByTestId("overview-validation")).toHaveText("Not validated");
  expect(validations).toBe(0);
  await page.getByTestId("validation-not-requested").click();
  await expect(page.getByTestId("validation-skipped")).toBeVisible();
  expect(validations).toBe(1);
});

test("keeps a signed model URL out of address history and storage", async ({ page }) => {
  const url = "https://example.invalid/model.xml?signature=temporary";
  await page.addInitScript((legacy) => {
    localStorage.setItem("sbml4humans.lastUrl", legacy);
  }, url);
  await page.route("**/api/url?*", async (route) => {
    const request = new URL(route.request().url());
    expect(request.origin).toBe(new URL(page.url()).origin);
    expect(request.searchParams.get("url")).toBe(url);
    await route.fulfill({
      path: new URL("../fixtures/repressilator.json", import.meta.url).pathname,
      contentType: "application/json",
      headers: { "X-SBML4Humans-Source": "abcdefghijklmnopqrstuv" },
    });
  });
  await page.route("**/api/validation/url?*", async (route) => {
    expect(new URL(route.request().url()).searchParams.get("snapshot")).toBe(
      "abcdefghijklmnopqrstuv",
    );
    await route.fulfill({ json: { entries: {}, skipped: "busy" } });
  });
  await page.goto("/");
  await expect(page.getByTestId("home-page")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("sbml4humans.lastUrl"))).toBeNull();
  await page.getByTestId("home-tab-url").click();
  await expect(page.getByTestId("url-input")).toHaveValue("");
  await page.getByTestId("url-input").fill(url);
  await page.getByTestId("url-submit").click();
  await expectReport(page);
  await expect(page).toHaveURL(/\/report$/);
  expect(await page.evaluate(() => localStorage.getItem("sbml4humans.lastUrl"))).toBeNull();
  await page.reload();
  await expect(page.getByTestId("no-report")).toBeVisible();
});
