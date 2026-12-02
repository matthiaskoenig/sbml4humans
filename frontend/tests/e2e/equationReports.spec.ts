import { expect, test } from "./test";
import { expectReport, query } from "./helpers";

test.use({
  launchOptions: {
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});
const EXAMPLE = "/examples/BIOMD0000000012";
/** An Antimony report is converted in a fresh worker which instantiates libSBML and Antimony. On the
 * two cpus of a CI runner, shared with four test workers, one conversion was measured at 13-15 s
 * (the default expectation is 10 s), against the 60 s limit the application itself sets. */
const ANTIMONY = { timeout: 30_000 };

test("groups Math, executable Code and model Reports and preserves Antimony downloads", async ({
  page,
}) => {
  // two conversions of Antimony, one of them after a reload, besides the rest of the page
  test.slow();
  await page.goto(EXAMPLE);
  await expectReport(page);
  const mode = page.getByTestId("equations-mode");
  await expect(mode.locator("option")).toHaveText(["Math", "Code", "Reports"]);
  await expect(page.getByTestId("equations-format")).toHaveCount(0);
  await mode.selectOption("code");
  const format = page.getByTestId("equations-format");
  await expect(format.locator("option")).toHaveText(["Python", "Diffrax/JAX", "Julia", "R"]);
  await format.selectOption("julia");
  await expect(page.getByTestId("equations-code-text")).toContainText("function f!");
  await mode.selectOption("reports");
  await expect(format.locator("option")).toHaveText(["Antimony", "Markdown", "Typst", "LaTeX"]);
  const source = page.getByTestId("equations-code-text");
  await expect(source).toContainText("model *BIOMD0000000012()", ANTIMONY);
  await expect(source).toContainText("Reaction1:", ANTIMONY);
  await expect(source).toContainText("t_ave :=", ANTIMONY);
  await expect(source).toContainText("unit", ANTIMONY);
  const downloadEvent = page.waitForEvent("download");
  await page.getByTestId("equations-code-download").click();
  expect((await downloadEvent).suggestedFilename()).toBe("BIOMD0000000012.ant");
  await page.reload();
  await expect(mode).toHaveValue("reports");
  await expect(format).toHaveValue("antimony");
  await expect(source).toContainText("Reaction1:", ANTIMONY);
  await format.selectOption("markdown");
  await expect(page.getByTestId("equations-code-filename")).toHaveText("BIOMD0000000012.md");
  await mode.selectOption("math");
  await expect(page.getByTestId("equation-row").first()).toBeVisible();
  await expect.poll(() => query(page, "code")).toBeNull();
});

test("shows defining formulas in table rows and Details with linked symbol selection", async ({
  page,
}) => {
  await page.goto(`${EXAMPLE}?pk=${encodeURIComponent("BIOMD0000000012/Reaction:Reaction1")}`);
  await expectReport(page);
  const table = page.getByTestId("workspace-tables");
  const reaction = table.locator('tr[data-pk="BIOMD0000000012/Reaction:Reaction1"]');
  const formula = reaction.getByTestId("element-equations");
  await expect(formula).toContainText("kd");
  await expect(page.getByTestId("inspector").getByTestId("element-equations")).toContainText("kd");
  await formula.locator('[data-pk="BIOMD0000000012/Parameter:kd_mRNA"]').click();
  await expect(page.getByTestId("inspector-id")).toHaveText("kd_mRNA");
  await page.goto(`${EXAMPLE}?pk=${encodeURIComponent("BIOMD0000000012/Parameter:t_ave")}`);
  await expect(page.getByTestId("inspector-id")).toHaveText("t_ave");
  const rule = page.getByTestId("inspector").getByTestId("element-equations");
  await expect(rule).toContainText("ln");
  await expect(
    table.locator('tr[data-pk="BIOMD0000000012/Parameter:t_ave"]').getByTestId("element-equations"),
  ).toContainText("ln");
});

test("keeps grouped tabs keyboard accessible and remembers the selected code format", async ({
  page,
}) => {
  await page.goto(`${EXAMPLE}?view=equations`);
  await expectReport(page);
  await page.getByTestId("equations-tab-math").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("equations-tab-code")).toBeFocused();
  await page.getByTestId("equations-format").selectOption("julia");
  await page.getByTestId("equations-tab-code").press("ArrowRight");
  await expect(page.getByTestId("equations-tab-reports")).toBeFocused();
  await expect(page.getByTestId("equations-code-text")).toContainText(
    "model *BIOMD0000000012()",
    ANTIMONY,
  );
  await page.getByTestId("equations-tab-reports").press("ArrowLeft");
  await expect(page.getByTestId("equations-format")).toHaveValue("julia");
});

for (const focused of [false, true]) {
  test(`offers complete-model Antimony for FBC models in ${focused ? "focused" : "embedded"} equations`, async ({
    page,
  }) => {
    await page.goto(`/examples/fbc_example%20(fbc_example.xml)${focused ? "?view=equations" : ""}`);
    await expectReport(page);
    await expect(page.getByTestId("model-math-panel")).toBeVisible();
    if (focused) await page.getByTestId("equations-tab-reports").click();
    else await page.getByTestId("equations-mode").selectOption("reports");
    await expect(page.getByTestId("equations-code-text")).toContainText(
      "model *fbc_example()",
      ANTIMONY,
    );
    await expect(page.getByTestId("equations-format")).toHaveValue("antimony");
  });
}
