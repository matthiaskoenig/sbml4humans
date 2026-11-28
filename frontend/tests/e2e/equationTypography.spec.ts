import { expect, test } from "@playwright/test";

import { expectReport, query } from "./helpers";

test.use({
  launchOptions: {
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});

test("shows comp prefixes clearly and keeps flattened identifiers and linked selection intact", async ({
  page,
}) => {
  const pk = "icg_body/Species:LI__icg";
  await page.goto(
    `/examples/icg_model?entry=${encodeURIComponent("./models/icg_body_flat.xml")}&pk=${encodeURIComponent(pk)}`,
  );
  await expectReport(page);
  await expect(page.getByTestId("inspector-id")).toHaveText("LI__icg");
  const equations = page.getByTestId("equations-view");
  const row = equations.locator(`[data-equation-of="${pk}"]`);
  await expect(row).toBeInViewport();
  await expect(row.getByTestId("equation-lhs")).toContainText("LI:icg");
  await expect(row.getByTestId("equation-rhs")).toContainText("LI:ICGIM");
  await expect(row.getByTestId("equation-rhs")).not.toContainText("LI__");
  const italicLatin = await row
    .locator(".katex-html .mathnormal,.katex-html .mathit")
    .allTextContents();
  expect(italicLatin.some((text) => /^[A-Za-z]+$/.test(text))).toBe(false);

  const ratePk = "icg_body/Reaction:LI__ICGIM";
  await row.locator(`.katex-html [data-pk="${ratePk}"]`).click();
  await expect.poll(() => query(page, "pk")).toBe(ratePk);
  await expect(page.getByTestId("inspector-id")).toHaveText("LI__ICGIM");
  await expect(equations.locator(`[data-equation-of="${ratePk}"]`)).toBeInViewport();
  await expect(equations.locator(`[data-equation-of="${ratePk}"]`)).toHaveClass(/bg-selected/);
});

test("formats flattened child math in a hierarchical model without inventing links", async ({
  page,
}) => {
  const pk = "icg_body/Species:Cli_plasma_icg";
  await page.goto(
    `/examples/icg_model?entry=${encodeURIComponent("./models/icg_body.xml")}&pk=${encodeURIComponent(pk)}`,
  );
  await expectReport(page);
  const row = page.getByTestId("equations-view").locator(`[data-equation-of="${pk}"]`);
  await expect(row).toBeInViewport();
  await expect(row.getByTestId("equation-rhs")).toContainText("LI:ICGIM");
  await expect(row.locator('[data-pk*="LI__"]')).toHaveCount(0);
  await expect(page.getByTestId("inspector-id")).toHaveText("Cli_plasma_icg");
});

test("uses upright generated names and raw math in tables and Details", async ({ page }) => {
  const pk = "BIOMD0000000012/AssignmentRule:t_ave";
  await page.goto(`/examples/BIOMD0000000012?pk=${encodeURIComponent(pk)}`);
  await expectReport(page);
  const inspector = page.getByTestId("inspector-id");
  await expect(inspector).toHaveText("t_ave");
  await expect(inspector).toHaveCSS("font-style", "normal");
  await page.getByTestId("workspace-table-type").selectOption("AssignmentRule");
  const name = page
    .getByTestId("workspace-tables")
    .locator(`[data-pk="${pk}"] [data-testid=report-name]`);
  await expect(name).toHaveCSS("font-style", "normal");
  const math = page.getByTestId("workspace-tables").getByTestId("math").first();
  await expect(math.locator(".mathit")).toHaveCount(0);
  const detailMath = page.getByTestId("inspector").getByTestId("math").first();
  await expect(detailMath).toBeVisible();
  await expect(detailMath.locator(".mathit")).toHaveCount(0);
});
