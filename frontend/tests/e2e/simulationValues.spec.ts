import { expect, test } from "./test";
import { paste } from "./helpers";

const computedModel = `<sbml xmlns="http://www.sbml.org/sbml/level3/version2/core" level="3" version="2"><model id="m"><listOfCompartments><compartment id="V" size="1" constant="true"/></listOfCompartments><listOfSpecies><species id="S" compartment="V" initialAmount="10" hasOnlySubstanceUnits="true" boundaryCondition="false" constant="false"/></listOfSpecies><listOfParameters><parameter id="k" value="0.1" constant="true"/><parameter id="a" value="17" constant="false"/><parameter id="b" value="18" constant="false"/><parameter id="p" constant="true"/></listOfParameters><listOfInitialAssignments><initialAssignment symbol="p"><math xmlns="http://www.w3.org/1998/Math/MathML"><apply><times/><cn>2</cn><ci>k</ci></apply></math></initialAssignment></listOfInitialAssignments><listOfRules><assignmentRule variable="b"><math xmlns="http://www.w3.org/1998/Math/MathML"><apply><times/><ci>k</ci><ci>S</ci></apply></math></assignmentRule><assignmentRule variable="a"><math xmlns="http://www.w3.org/1998/Math/MathML"><apply><plus/><ci>b</ci><cn>2</cn></apply></math></assignmentRule></listOfRules><listOfReactions><reaction id="R" reversible="false"><listOfReactants><speciesReference species="S" stoichiometry="1" constant="true"/></listOfReactants><kineticLaw><math xmlns="http://www.w3.org/1998/Math/MathML"><apply><times/><ci>k</ci><ci>S</ci></apply></math></kineticLaw></reaction></listOfReactions></model></sbml>`;

test("updates calculated table values without changing model defaults or rounding experimental values", async ({
  page,
}) => {
  await paste(page, computedModel);
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 1", { timeout: 60_000 });
  await expect(page.getByTestId("simulation-end")).toHaveValue("10");
  await page.getByTestId("workspace-table-type").selectOption("Parameter");
  const table = page.getByTestId("table-Parameter");
  const row = (id: string) => table.locator(`tr[data-pk="m/Parameter:${id}"]`);
  const computed = (id: string) => row(id).getByTestId("simulation-computed-value");
  const input = (id: string) => row(id).getByTestId("simulation-input");
  await expect(computed("b")).toHaveText("1");
  await expect(computed("a")).toHaveText("3");
  await expect(input("p")).toHaveValue("0.2");
  const live = (section: string, pk: string) =>
    page
      .getByTestId(section)
      .locator(`[data-equation-of="m/${pk}"]`)
      .getByTestId("equation-live-value");
  await expect(live("equations-odeAssignments", "Parameter:a")).toContainText("3.00");
  await expect(live("equations-odeSystem", "Species:S")).toContainText("10.00");
  await expect(live("equations-odeInitial", "Species:S")).toContainText("10.00");
  await expect(live("equations-odeInitial", "Parameter:p")).toContainText("0.20");
  const liveWidth = (await live("equations-odeSystem", "Species:S").boundingBox())!.width;
  await expect(row("a").getByTestId("simulation-scan-open")).toHaveCount(0);
  await expect(row("b").getByTestId("simulation-scan-open")).toHaveCount(0);
  const valueColumn = await table
    .locator("thead th")
    .evaluateAll((headers) =>
      headers.findIndex((header) => header.getAttribute("aria-label") === "value"),
    );
  await expect(row("a").locator("td").nth(valueColumn)).toHaveText("17");
  await expect(row("b").locator("td").nth(valueColumn)).toHaveText("18");
  await input("k").fill("0.123456789");
  await input("k").press("Tab");
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 2", { timeout: 60_000 });
  await expect(input("k")).toHaveValue("0.1235");
  await expect(computed("b")).toHaveText("1.235");
  await expect(computed("a")).toHaveText("3.235");
  await expect(input("p")).toHaveValue("0.2469");
  await expect(live("equations-odeInitial", "Parameter:p")).toContainText("0.25");
  await expect(row("k").locator("td").nth(valueColumn)).toHaveText("0.1");
  await input("k").focus();
  await expect(input("k")).toHaveValue("0.123456789");
  await input("k").press("Tab");
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 2");
  const exactComputed = async () =>
    Number.parseFloat(
      (await computed("b").locator("..").getAttribute("title"))!.replace("Simulated value ", ""),
    );
  await page.getByTestId("simulation-time-slider").press("End");
  await expect.poll(exactComputed).toBeCloseTo(0.123456789 * 10 * Math.exp(-0.123456789 * 10), 6);
  await expect(row("b").locator("td").nth(valueColumn)).toHaveText("18");
  const stateAtEnd = (10 * Math.exp(-0.123456789 * 10)).toFixed(2);
  await expect(live("equations-odeSystem", "Species:S")).toContainText(stateAtEnd);
  await expect(live("equations-odeInitial", "Species:S")).toContainText("10.00");
  await expect(live("equations-odeInitial", "Parameter:p")).toContainText("0.25");
  expect((await live("equations-odeSystem", "Species:S").boundingBox())!.width).toBe(liveWidth);
  await page.getByTestId("simulation-play").click();
  await expect(live("equations-odeSystem", "Species:S")).not.toContainText(stateAtEnd);
  await page.getByTestId("simulation-play").click();
});

test("keeps the time cursor prominent against light and dark plot backgrounds", async ({
  page,
}) => {
  await paste(page, computedModel);
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 1", { timeout: 60_000 });
  await page.getByTestId("simulation-time-slider").press("ArrowRight");
  for (const theme of ["light", "dark"]) {
    await page.getByRole("button", { name: `Switch to ${theme} theme`, exact: true }).click();
    const cursor = page.getByTestId("simulation-plot").locator(".plot-cursor");
    const appearance = await cursor.evaluate((element) => {
      const style = getComputedStyle(element);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d")!;
      const luminance = (color: string) => {
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data).map((value) => {
          const v = value / 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      const foreground = luminance(style.borderInlineStartColor);
      const background = luminance(
        getComputedStyle(element.closest(".simulation-plot")!).backgroundColor,
      );
      return {
        contrast:
          (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05),
        width: element.getBoundingClientRect().width,
        stroke: style.borderInlineStartStyle,
      };
    });
    expect(appearance.contrast).toBeGreaterThanOrEqual(7);
    expect(appearance.width).toBeGreaterThanOrEqual(2);
    expect(appearance.stroke).toBe("solid");
    await page.screenshot({ path: `test-results/simulation-cursor-${theme}.png` });
  }
});

test("shows initialized concentrations separately from editable initial amounts", async ({
  page,
}) => {
  await paste(
    page,
    computedModel
      .replace('size="1"', 'size="2"')
      .replace('hasOnlySubstanceUnits="true"', 'hasOnlySubstanceUnits="false"'),
  );
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 1", { timeout: 60_000 });
  const initialized = page
    .getByTestId("equations-odeInitial")
    .locator('[data-equation-of="m/Species:S"]')
    .getByTestId("equation-live-value");
  await expect(initialized).toContainText("5.00");
  await page.getByTestId("workspace-table-type").selectOption("Species");
  const amount = page.locator('tr[data-pk="m/Species:S"]').getByTestId("simulation-input");
  await expect(amount).toHaveValue("10");
  await amount.fill("20");
  await amount.press("Tab");
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 2", { timeout: 60_000 });
  await expect(initialized).toContainText("10.00");
  await page.getByTestId("simulation-time-slider").press("End");
  await expect(initialized).toContainText("10.00");
  await expect(initialized).toHaveAttribute("title", "S(0) = 10 (initialized at t = 0)");
});

test("starts the Noble CellML model with a bounded 0 to 10 adaptive preview", async ({ page }) => {
  await page.goto("/");
  await page
    .getByTestId("file-input")
    .setInputFiles(
      new URL("../../public/data/models/physiome/2a6/noble_1962.cellml", import.meta.url).pathname,
    );
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 1", { timeout: 60_000 });
  await expect(page.getByTestId("simulation-end")).toHaveValue("10");
  await expect(page.getByTestId("simulation-error")).toHaveCount(0);
  await expect(page.getByTestId("simulation-plot")).toBeVisible();
  await expect(page.getByTestId("simulation-series-toggle")).toHaveCount(4);
});
