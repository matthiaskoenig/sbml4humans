import { readFileSync } from "node:fs";

import { expect, test } from "./test";
import { focusView, paste } from "./helpers";

test.use({
  launchOptions: {
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});

test("shows declared ODE initial values and debugger-style hints", async ({ page }) => {
  await page.goto("/examples/BIOMD0000000012");
  await page.getByRole("button", { name: "Close simulation", exact: true }).click();
  await focusView(page, "equations");
  const view = page.getByTestId("equations-view");
  const initial = view.getByTestId("equations-odeInitial");
  await expect(initial).toBeVisible();
  await expect(initial.getByTestId("equation-row")).toHaveCount(6);
  await expect(initial.locator('[data-equation-of$="Species:Y"]')).toContainText("20");
  const ode = view.getByTestId("equations-odeSystem");
  await expect(ode.getByTestId("equation-initial-hint")).toHaveCount(6);
  await expect(ode.locator('[data-equation-of$="Species:Y"]')).toContainText("20");
  await ode.locator('[data-equation-of$="Species:Y"]').getByTestId("equation-initial-hint").focus();
  await expect(page.getByTestId("equation-symbol-initial")).toContainText("Declared initial value");
  await expect(page.getByTestId("equation-symbol-initial")).toContainText("20");
});

test("keeps initialization expressions, overrides and unspecified values honest", async ({
  page,
}) => {
  await paste(
    page,
    readFileSync(new URL("../fixtures/initial_values.xml", import.meta.url), "utf8"),
  );
  await page.getByRole("button", { name: "Close simulation", exact: true }).click();
  await focusView(page, "equations");
  const view = page.getByTestId("equations-view");
  const initial = view.getByTestId("equations-odeInitial");
  const state = (id: string) =>
    initial.locator(`[data-equation-of="initial_values/Parameter:${id}"]`);
  await expect(state("x")).toContainText("0");
  await expect(state("z")).toContainText("5");
  await expect(state("z")).not.toContainText("99");
  await expect(state("y")).toHaveCount(0);
  await expect(state("k")).toContainText("z");
  await expect(initial.locator('[data-equation-of="initial_values/Species:S"]')).toContainText("W");
  const odes = view.getByTestId("equations-odeSystem");
  await expect(
    odes
      .locator('[data-equation-of="initial_values/Parameter:y"]')
      .getByTestId("equation-initial-hint"),
  ).toContainText(/not specified/i);
  const toggle = page.getByRole("button", { name: "Show initial value hints", exact: true });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.click();
  await expect(odes.getByTestId("equation-initial-hint")).toHaveCount(0);
  await expect(state("x")).toBeVisible();
  await toggle.click();
  await expect(odes.getByTestId("equation-initial-hint").first()).toBeVisible();
});

test("keeps initial conditions usable in the dashboard and on a phone", async ({ page }) => {
  await page.goto("/examples/BIOMD0000000012?network=kinetic");
  const initial = page.getByTestId("equations-odeInitial");
  await expect(initial).toBeInViewport();
  await expect(initial.getByTestId("equation-row")).toHaveCount(6);
  await expect(page.getByTestId("network-canvas").locator("canvas")).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId("network-status")).toHaveCount(0, { timeout: 30_000 });
  await page.screenshot({ path: "test-results/initial-values-dashboard.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await focusView(page, "equations");
  await initial.scrollIntoViewIfNeeded();
  await expect(initial).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: "test-results/initial-values-phone.png" });
});
