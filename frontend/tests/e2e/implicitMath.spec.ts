import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { focusView, paste, query, search } from "./helpers";

const source = readFileSync(
  new URL("../../../backend/tests/data/implicit-math.xml", import.meta.url),
  "utf8",
);

test.use({
  launchOptions: {
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});

test("Math retains algebraic residuals, delayed expressions, selection and filtering", async ({
  page,
}) => {
  await paste(page, source);
  await focusView(page, "equations");
  const equations = page.getByTestId("equations-view");
  const residuals = equations.getByTestId("equations-odeAlgebraic");
  await expect(residuals.locator(".katex-html").first()).toContainText("0=");
  await expect(
    equations.getByTestId("equations-odeSystem").getByTestId("equations-count"),
  ).toHaveText("2");
  await expect(equations.locator(".katex-error")).toHaveCount(0);
  await expect(equations.getByTestId("error-message")).toHaveCount(0);
  await expect(equations.getByTestId("equations-unsupported")).toHaveCount(0);
  await expect(
    equations.getByTestId("equations-odeSystem").getByTestId("equation-rhs").first(),
  ).toContainText("delay");
  await residuals.locator('.katex-html [data-pk="implicit/Parameter:z"]').click();
  await expect.poll(() => query(page, "pk")).toBe("implicit/Parameter:z");
  await expect(
    residuals.locator('[data-equation-of="implicit/AlgebraicRule:algebraicRule.0"]'),
  ).toHaveClass(/bg-selected/);
  await search(page, "delay");
  await page.getByTestId("search-filter-toggle").click();
  await expect(residuals).toHaveCount(0);
  await expect(
    equations.getByTestId("equations-odeSystem").getByTestId("equations-count"),
  ).toHaveText("1 / 2");
});

test("document exports retain the mixed system and executable exports explain their limits", async ({
  page,
}) => {
  await paste(page, source);
  const mode = page.getByTestId("equations-mode");
  await mode.selectOption("code");
  const notice = page.getByTestId("equations-unsupported");
  await expect(notice).toContainText("export limitations");
  await expect(notice).toContainText("algebraic rule");
  await expect(notice).toContainText("delay");
  await expect(page.getByTestId("equations-code-error")).toBeVisible();
  await mode.selectOption("reports");
  const format = page.getByTestId("equations-format");
  for (const value of ["markdown", "typst", "latex"]) {
    await format.selectOption(value);
    await expect(page.getByTestId("equations-code-text")).toContainText("Algebraic rules");
    await expect(page.getByTestId("equations-code-text")).toContainText("delay");
    await expect(notice).toHaveCount(0);
  }
  await mode.selectOption("math");
  await expect(page.getByTestId("equations-odeAlgebraic")).toBeVisible();
  await expect(page.getByTestId("equations-odeSystem").getByTestId("equations-count")).toHaveText(
    "2",
  );
});
