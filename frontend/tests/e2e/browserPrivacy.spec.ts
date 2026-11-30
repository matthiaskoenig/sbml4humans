import { expect, test } from "./test";
import { readFileSync } from "node:fs";
import { expectReport, REPRESSILATOR_FILE } from "./helpers";

test("a local file stays local when validation is requested", async ({ page }) => {
  const uploads: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") uploads.push(request.url());
  });
  await page.goto("/");
  await page.getByTestId("file-input").setInputFiles(REPRESSILATOR_FILE);
  await expectReport(page);
  await expect(page.getByTestId("validation-not-requested")).toBeVisible();
  await expect(page.getByTestId("overview-validation")).toHaveText("Not validated");
  await page.getByTestId("validation-not-requested").click();
  await expect(page.getByTestId("validation-warnings").first()).toHaveText("37 warnings", {
    timeout: 30000,
  });
  expect(uploads).toEqual([]);
});

test("keeps a signed model URL out of address history and reuses its original bytes", async ({
  page,
}) => {
  const url = "https://models.example.org/model.xml?signature=temporary";
  let downloads = 0;
  await page.addInitScript((value) => localStorage.setItem("sbml4humans.lastUrl", value), url);
  await page.route(url, (route) => {
    downloads++;
    return route.fulfill({
      body: readFileSync(REPRESSILATOR_FILE),
      contentType: "application/xml",
      headers: { "access-control-allow-origin": "*" },
    });
  });
  await page.goto("/");
  expect(await page.evaluate(() => localStorage.getItem("sbml4humans.lastUrl"))).toBeNull();
  await page.getByTestId("home-tab-url").click();
  await expect(page.getByTestId("url-input")).toHaveValue("");
  await page.getByTestId("url-input").fill(url);
  await page.getByTestId("url-submit").click();
  await expectReport(page);
  await expect(page).toHaveURL(/\/report$/);
  expect(await page.evaluate(() => localStorage.getItem("sbml4humans.lastUrl"))).toBeNull();
  await expect(page.getByTestId("validation-warnings").first()).toHaveText("37 warnings", {
    timeout: 30000,
  });
  await page.getByTestId("equations-mode").selectOption("code");
  await expect(page.getByTestId("equations-code-filename")).toHaveText("BIOMD0000000012.py");
  expect(downloads).toBe(1);
  await page.reload();
  await expect(page.getByTestId("no-report")).toBeVisible();
});
