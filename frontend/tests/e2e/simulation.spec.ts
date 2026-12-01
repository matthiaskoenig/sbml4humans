import { expect, test } from "./test";
import { paste } from "./helpers";

const decay = `<sbml xmlns="http://www.sbml.org/sbml/level3/version2/core" level="3" version="2"><model id="decay" timeUnits="second"><listOfCompartments><compartment id="V" size="1" constant="true"/></listOfCompartments><listOfSpecies><species id="S" compartment="V" initialAmount="10" hasOnlySubstanceUnits="true" boundaryCondition="false" constant="false"/></listOfSpecies><listOfParameters><parameter id="k" value="0.1" constant="true"/></listOfParameters><listOfReactions><reaction id="R" reversible="false"><listOfReactants><speciesReference species="S" stoichiometry="1" constant="true"/></listOfReactants><kineticLaw><math xmlns="http://www.w3.org/1998/Math/MathML"><apply><times/><ci>k</ci><ci>S</ci></apply></math></kineticLaw></reaction></listOfReactions></model></sbml>`;

test.use({
  launchOptions: {
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});

test("runs a real time course, shares plot checkboxes and reruns edited parameters", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await paste(page, decay);
  await page.getByTestId("simulation-open").click();
  const run = page.getByTestId("simulation-run");
  await expect(run).toBeEnabled({ timeout: 60_000 });
  await page.getByTestId("simulation-end").fill("10");
  await page.getByTestId("simulation-points").fill("101");
  await run.click();
  await expect(page.getByTestId("simulation-plot")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 1");
  await page.getByTestId("simulation-time-slider").press("End");
  const legend = page.getByTestId("simulation-series-toggle").locator("..");
  await expect
    .poll(async () => Number.parseFloat(await legend.locator(".legend-value").innerText()))
    .toBeCloseTo(10 * Math.exp(-1), 4);
  await page.getByTestId("simulation-table-plot").uncheck();
  await expect(page.getByTestId("simulation-series-toggle")).not.toBeChecked();
  await page.getByTestId("simulation-series-toggle").check();
  await expect(page.getByTestId("simulation-table-plot")).toBeChecked();
  await page.getByTestId("simulation-scale-log").click();
  await page.getByTestId("simulation-scale-linear").click();
  await page.getByTestId("workspace-table-type").selectOption("Parameter");
  const input = page.locator('tr[data-pk="decay/Parameter:k"]').getByTestId("simulation-input");
  await input.fill("0.2");
  await input.press("Tab");
  await run.click();
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 2", { timeout: 60_000 });
  await page.getByTestId("simulation-time-slider").press("End");
  await expect
    .poll(async () => Number.parseFloat(await legend.locator(".legend-value").innerText()))
    .toBeCloseTo(10 * Math.exp(-2), 4);
  await page.getByTestId("workspace-table-type").selectOption("Species");
  const initial = page.locator('tr[data-pk="decay/Species:S"]').getByTestId("simulation-input");
  await initial.fill("20");
  await initial.press("Tab");
  await run.click();
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 3", { timeout: 60_000 });
  await page.getByTestId("simulation-time-slider").press("End");
  await expect
    .poll(async () => Number.parseFloat(await legend.locator(".legend-value").innerText()))
    .toBeCloseTo(20 * Math.exp(-2), 4);
  await page.getByTestId("simulation-map-node-sizes").check();
  await page.getByTestId("simulation-map-edge-widths").check();
  await page.getByTestId("simulation-play").click();
  await expect
    .poll(async () => Number(await page.getByTestId("simulation-time-slider").inputValue()))
    .toBeLessThan(100);
  await expect
    .poll(async () => Number(await page.getByTestId("simulation-time-slider").inputValue()))
    .toBeGreaterThan(0);
  await page.getByTestId("simulation-play").click();
  await page.screenshot({ path: "test-results/simulation-decay.png" });
});

test("supports a simulation and editable tables on a phone", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await paste(page, decay);
  await page.getByTestId("simulation-open-view").click();
  await expect(page.getByTestId("simulation-run")).toBeEnabled({ timeout: 60_000 });
  await page.getByTestId("simulation-end").fill("10");
  await page.getByTestId("simulation-run").click();
  await expect(page.getByTestId("simulation-series-toggle")).toHaveCount(1, { timeout: 60_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: "test-results/simulation-phone.png" });
  await page.getByTestId("view-tables").click();
  await expect(page.getByTestId("table-Species").getByTestId("simulation-input")).toBeVisible();
});

test("can cancel model preparation without publishing a late result", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/compiler-*.wasm", async (route) => {
    await gate;
    await route.continue();
  });
  try {
    await paste(page, decay);
    await page.getByTestId("simulation-open").click();
    await expect(page.getByTestId("simulation-cancel")).toBeVisible();
    await page.getByTestId("simulation-cancel").click();
    release();
    await expect(page.getByTestId("simulation-status")).toHaveCount(0);
    await expect(page.getByTestId("simulation-series-toggle")).toHaveCount(0);
  } finally {
    release();
  }
});

test("shows a standard repressilator time course in the dashboard", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/examples/BIOMD0000000012");
  await page.getByTestId("simulation-open").click();
  await expect(page.getByTestId("simulation-run")).toBeEnabled({ timeout: 60_000 });
  await page.getByTestId("simulation-run").click();
  await expect(page.getByTestId("simulation-series-toggle")).toHaveCount(6, { timeout: 60_000 });
  await expect(page.getByTestId("simulation-plot")).toBeVisible();
  await page.screenshot({ path: "test-results/simulation-repressilator.png" });
});
