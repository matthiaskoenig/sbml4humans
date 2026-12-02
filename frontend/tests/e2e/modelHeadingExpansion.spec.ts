import { expect, test } from "./test";
import { expectReport } from "./helpers";
test.use({
  launchOptions: {
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});
const EXAMPLE = "/examples/BIOMD0000000012";
const PX = "BIOMD0000000012/Species:PX";

test("puts defining equations last and shares expansion settings across Tables, Details and Equations", async ({
  page,
}) => {
  await page.goto(`${EXAMPLE}?pk=${encodeURIComponent(PX)}`);
  await expectReport(page);
  const table = page.getByTestId("workspace-tables");
  // The automatic inspection adds the input columns. Open an anchored menu after that reflow.
  await expect(table.getByTestId("simulation-input")).toHaveCount(6);
  const header = table.locator("thead th").last();
  await expect(header).toContainText("defining equations");
  const formula = table.locator(`tr[data-pk="${PX}"]`).getByTestId("element-equations");
  const detail = page.getByTestId("inspector").getByTestId("element-equations");
  const rate = (root: typeof formula) => root.locator('[data-pk*="/Reaction:"]');
  await expect(rate(formula).first()).toBeVisible();
  await header.getByTestId("equation-options").click();
  const global = header.getByTestId("equation-options-popover");
  await global.getByRole("checkbox", { name: "Expand reaction rates" }).check();
  await expect(rate(formula)).toHaveCount(0);
  await expect(rate(detail)).toHaveCount(0);
  await expect(formula.locator('[data-pk="BIOMD0000000012/Parameter:k_tl"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await detail.getByTestId("equation-row-options").click();
  const local = detail.getByTestId("equation-row-options-popover");
  await local.getByRole("checkbox", { name: "Expand assignment rules" }).check();
  await expect(formula.locator('[data-pk="BIOMD0000000012/Parameter:k_tl"]')).toHaveCount(0);
  await expect(detail.locator('[data-pk="BIOMD0000000012/Parameter:k_tl"]')).toHaveCount(0);
  await local.getByRole("checkbox", { name: "Expand reaction rates" }).uncheck();
  await expect(rate(formula).first()).toBeVisible();
  await expect(rate(detail).first()).toBeVisible();
  await expect(
    page
      .getByTestId("equations-odeSystem")
      .locator(`[data-equation-of="${PX}"] [data-testid=equation-rhs] [data-pk*="/Reaction:"]`)
      .first(),
  ).toBeVisible();
});

test("makes the model name primary and keeps warnings quiet and accessible", async ({ page }) => {
  await page.goto(EXAMPLE);
  await expectReport(page);
  const bar = page.getByTestId("app-bar");
  const title = bar.getByTestId("model-name");
  await expect(title).toHaveText("Elowitz2000 - Repressilator");
  await expect(title).toHaveCSS("font-size", "18px");
  await expect(bar.getByTestId("model-id")).toHaveText("BIOMD0000000012");
  const warning = page.getByTestId("validation-warnings");
  await expect(warning).toBeVisible();
  await expect(warning).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(warning).toHaveCSS("border-top-width", "0px");
  await warning.click();
  await expect(page.getByTestId("inspector-header")).toContainText("SBMLDocument");
  for (const width of [1100, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(title).toBeVisible();
    // The narrow layout replaces the dashboard when the report page renders the change of the
    // media query, after `setViewportSize` has returned: on a loaded machine the dashboard, its
    // Details panel 448 px wide, was still there at 390 px. Its inspector has a back button.
    if (width < 768) await expect(page.getByTestId("inspector-back")).toBeVisible();
    expect(
      await page
        .locator("html")
        .evaluate(
          (element) => element.scrollWidth <= element.ownerDocument.defaultView!.innerWidth,
        ),
    ).toBe(true);
  }
});
