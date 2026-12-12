import { expect, test } from "./test";
import { expectReport, paste, REPOSITORY } from "./helpers";

const decay = `<sbml xmlns="http://www.sbml.org/sbml/level3/version2/core" level="3" version="2"><model id="decay" timeUnits="second"><listOfCompartments><compartment id="V" size="1" constant="true"/></listOfCompartments><listOfSpecies><species id="S" compartment="V" initialAmount="10" hasOnlySubstanceUnits="true" boundaryCondition="false" constant="false"/></listOfSpecies><listOfParameters><parameter id="k" value="0.1" constant="true"/></listOfParameters><listOfReactions><reaction id="R" reversible="false"><listOfReactants><speciesReference species="S" stoichiometry="1" constant="true"/></listOfReactants><kineticLaw><math xmlns="http://www.w3.org/1998/Math/MathML"><apply><times/><ci>k</ci><ci>S</ci></apply></math></kineticLaw></reaction></listOfReactions></model></sbml>`;

test.use({
  launchOptions: {
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});

test("simulates the released Apixaban archive with more than 12 MiB of expanded content", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await page
    .getByTestId("file-input")
    .setInputFiles(
      `${REPOSITORY}frontend/public/data/models/repositories/apixaban-model/0.8.0/apixaban_model.omex`,
    );
  await expectReport(page, 60_000);
  await expect(
    page.getByTestId("simulation-error").or(page.getByTestId("simulation-plot")),
  ).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("simulation-error")).toHaveCount(0);
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 1");
  await expect(page.getByTestId("simulation-plot")).toBeVisible();
});

test("disables simulation controls for models without ODEs", async ({ page }) => {
  await paste(
    page,
    '<sbml xmlns="http://www.sbml.org/sbml/level3/version2/core" level="3" version="2"><model id="static"><listOfParameters><parameter id="p" value="1" constant="true"/></listOfParameters></model></sbml>',
  );
  await expect(page.getByTestId("workspace-panel-simulation")).toHaveCount(0);
  await expect(page.getByTestId("simulation-open")).toBeDisabled();
  await expect(page.getByTestId("simulation-open")).toHaveAttribute("title", /differential/);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("simulation-open-view")).toBeDisabled();
  await expect(page.getByTestId("simulation-open-view")).toHaveAttribute("title", /differential/);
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
  await run.click();
  await expect(page.getByTestId("simulation-plot")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 2");
  const info = page.getByTestId("simulation-info-popover");
  await expect(info).toBeHidden();
  await page.getByTestId("simulation-info").click();
  await expect(info).toBeVisible();
  await expect(info).toContainText("adaptive steps");
  await expect(info.getByTestId("simulation-wall-time")).toBeVisible();
  await expect(page.getByTestId("simulation-points")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(info).toBeHidden();
  await page.getByTestId("simulation-time-slider").press("End");
  const legend = page.getByTestId("simulation-series-toggle").locator("..");
  const exactLegendValue = async () =>
    Number.parseFloat((await legend.getAttribute("title"))!.split(" · ")[1]!);
  await expect(legend.locator(".legend-value")).toContainText("3.68");
  await expect.poll(exactLegendValue).toBeCloseTo(10 * Math.exp(-1), 4);
  await page.getByTestId("simulation-table-plot").uncheck();
  await expect(page.getByTestId("simulation-series-toggle")).not.toBeChecked();
  await page.getByTestId("simulation-select-all").click();
  await expect(page.getByTestId("simulation-table-plot")).toBeChecked();
  await page.getByTestId("simulation-deselect-all").click();
  await expect(page.getByTestId("simulation-table-plot")).not.toBeChecked();
  await page.getByTestId("simulation-series-toggle").check();
  await page.getByTestId("simulation-scale-log").click();
  await page.getByTestId("simulation-scale-linear").click();
  await page.getByTestId("workspace-table-type").selectOption("Parameter");
  const input = page.locator('tr[data-pk="decay/Parameter:k"]').getByTestId("simulation-input");
  await input.fill("0.2");
  await input.press("Tab");
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 3", { timeout: 60_000 });
  await page.getByTestId("simulation-time-slider").press("End");
  await expect.poll(exactLegendValue).toBeCloseTo(10 * Math.exp(-2), 4);
  await page.getByTestId("workspace-table-type").selectOption("Species");
  const initial = page.locator('tr[data-pk="decay/Species:S"]').getByTestId("simulation-input");
  await initial.fill("20");
  await initial.press("Tab");
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 4", { timeout: 60_000 });
  await page.getByTestId("simulation-time-slider").press("End");
  await expect.poll(exactLegendValue).toBeCloseTo(20 * Math.exp(-2), 4);
  await page.getByTestId("simulation-map-node-sizes").check();
  await page.getByTestId("simulation-map-edge-widths").check();
  const slider = page.getByTestId("simulation-time-slider");
  const finalFrame = Number(await slider.getAttribute("max"));
  await page.getByTestId("simulation-play").click();
  await expect.poll(async () => Number(await slider.inputValue())).toBeLessThan(finalFrame);
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(0);
  await page.getByTestId("simulation-play").click();
  await page.getByRole("button", { name: "Reset inputs", exact: true }).click();
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 5", { timeout: 60_000 });
  await expect(initial).toHaveValue("10");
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

const normal =
  '<apply><csymbol encoding="text" definitionURL="http://www.sbml.org/sbml/symbols/distrib/normal">normal</csymbol><cn>0.1</cn><cn>0.01</cn></apply>';
/** The decay with distrib declared, its rate `k` drawn from a normal distribution. */
const drawnDecay = decay
  .replace(
    'level="3" version="2">',
    'xmlns:distrib="http://www.sbml.org/sbml/level3/version1/distrib/version1" level="3" version="2" distrib:required="true">',
  )
  .replace(
    "</listOfParameters>",
    `</listOfParameters><listOfInitialAssignments><initialAssignment symbol="k"><math xmlns="http://www.w3.org/1998/Math/MathML">${normal}</math></initialAssignment></listOfInitialAssignments>`,
  );

test("simulates initial values drawn from a distribution as one fixed draw", async ({ page }) => {
  test.setTimeout(120_000);
  await paste(page, drawnDecay);
  await page.getByTestId("simulation-open").click();
  const run = page.getByTestId("simulation-run");
  await expect(run).toBeEnabled({ timeout: 60_000 });
  await page.getByTestId("simulation-end").fill("10");
  await run.click();
  await expect(page.getByTestId("simulation-plot")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 2");
  await expect(page.getByTestId("simulation-draw-seed")).toHaveText(
    "Initial values drawn from distributions are one fixed random draw (seed 0).",
  );
  await page.getByTestId("simulation-time-slider").press("End");
  const legend = page.getByTestId("simulation-series-toggle").locator("..");
  const exactLegendValue = async () =>
    Number.parseFloat((await legend.getAttribute("title"))!.split(" · ")[1]!);
  const drawn = await exactLegendValue();
  // the decay runs with the drawn rate, not with the mean of its distribution
  expect(drawn).not.toBeCloseTo(10 * Math.exp(-1), 6);
  expect(Math.abs(drawn - 10 * Math.exp(-1))).toBeLessThan(1);
  await run.click();
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 3");
  await page.getByTestId("simulation-time-slider").press("End");
  await expect.poll(exactLegendValue).toBe(drawn);
  // the draw the simulation runs is drawn in the equations, not an unsupported construct
  await expect(page.getByTestId("equation-drawn")).toHaveText("drawn (seed 0)");
  await expect(page.getByTestId("equations-unsupported")).toHaveCount(0);
  await expect(page.getByTestId("overview-unsupported")).toHaveCount(0);
});

test("keeps a draw the engine refuses unsupported", async ({ page }) => {
  test.setTimeout(120_000);
  // a draw in a kinetic law is no initial value: the engine refuses the model and draws nothing
  await paste(
    page,
    drawnDecay.replace(
      "<apply><times/><ci>k</ci><ci>S</ci></apply>",
      `<apply><times/>${normal}<ci>S</ci></apply>`,
    ),
  );
  await page.getByTestId("simulation-open").click();
  await expect(page.getByTestId("simulation-error")).toContainText(
    "a draw is compiled only in an initial assignment",
    { timeout: 60_000 },
  );
  await expect(page.getByTestId("overview-unsupported")).toHaveText("distrib function");
  await expect(page.getByTestId("equations-unsupported").locator("li")).toHaveCount(2);
  await expect(page.getByTestId("equation-drawn")).toHaveCount(0);
  await expect(page.getByTestId("simulation-draw-seed")).toHaveCount(0);
});

test("keeps the plot height stable during integration", async ({ page }) => {
  test.setTimeout(120_000);
  await paste(page, decay);
  const completedRuns = page.getByTestId("simulation-run-count");
  await expect(completedRuns).toHaveText("Run 1", { timeout: 60_000 });
  const sync = page.getByTestId("simulation-run");
  await expect(sync).toHaveAccessibleName("Simulation synchronized");
  await expect(sync).toHaveText("");
  const buttonSize = await sync.boundingBox();
  expect(buttonSize!.width).toBeLessThanOrEqual(28);
  await page.getByTestId("workspace-table-type").selectOption("Parameter");
  const plot = page.getByTestId("simulation-plot");
  await expect(plot).toBeVisible();
  const previous = await plot.boundingBox();
  await page.evaluate(() => {
    const release = new Promise<void>((resolve) => {
      window.addEventListener("release-simulation-run", () => resolve(), { once: true });
    });
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (
      message: { kind?: string },
      options?: Transferable[] | StructuredSerializeOptions,
    ) {
      if (message?.kind !== "run") {
        Reflect.apply(post, this, options ? [message, options] : [message]);
        return;
      }
      Worker.prototype.postMessage = post;
      void release.then(() => Reflect.apply(post, this, options ? [message, options] : [message]));
    };
  });
  const input = page.locator('tr[data-pk="decay/Parameter:k"]').getByTestId("simulation-input");
  await input.fill("0.2");
  await input.press("Tab");
  await expect(page.getByTestId("simulation-status")).toContainText("Integrating");
  await expect(page.getByTestId("simulation-cancel")).toHaveAccessibleName("Cancel simulation");
  await expect(page.getByTestId("simulation-cancel")).toHaveText("");
  const info = page.getByTestId("simulation-info-popover");
  await expect(info).toBeHidden();
  expect((await plot.boundingBox())?.height).toBe(previous?.height);
  await page.getByTestId("simulation-info").click();
  await expect(info).toBeVisible();
  await expect(info).toContainText("Integrating");
  expect((await plot.boundingBox())?.height).toBe(previous?.height);
  await page.evaluate(() => window.dispatchEvent(new Event("release-simulation-run")));
  await expect(completedRuns).toHaveText("Run 2", { timeout: 60_000 });
  await expect(page.getByTestId("simulation-run")).toHaveAccessibleName("Simulation synchronized");
  expect((await page.getByTestId("simulation-run").boundingBox())!.width).toBe(buttonSize!.width);
  expect((await plot.boundingBox())?.height).toBe(previous?.height);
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
  await expect(page.getByTestId("simulation-series-toggle")).toHaveCount(6, { timeout: 60_000 });
  await expect(page.getByTestId("simulation-plot")).toBeVisible();
  const details = await page.getByTestId("workspace-panel-details").boundingBox();
  const simulation = await page.getByTestId("workspace-panel-simulation").boundingBox();
  const equations = await page.getByTestId("workspace-panel-equations").boundingBox();
  expect(details).not.toBeNull();
  expect(simulation!.y).toBeGreaterThan(details!.y);
  expect(Math.abs(simulation!.x - details!.x)).toBeLessThan(2);
  expect(equations!.height).toBeGreaterThan(simulation!.height);
  await page.screenshot({ path: "test-results/simulation-repressilator.png" });
});

test("scans a slider range and compares curves against its default", async ({ page }) => {
  test.setTimeout(120_000);
  await paste(page, decay);
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 1", { timeout: 60_000 });
  await page.getByTestId("simulation-end").fill("10");
  await page.getByTestId("simulation-run").click();
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 2");
  await page.getByTestId("workspace-table-type").selectOption("Parameter");
  const row = page.locator('tr[data-pk="decay/Parameter:k"]');
  await expect(row.getByTestId("simulation-input")).toHaveCount(1);
  await expect(
    page.getByTestId("table-Parameter").locator('thead th[aria-label="value"]'),
  ).toHaveCount(1);
  await row.getByTestId("simulation-slider").press("End");
  await expect(row.locator('[data-direction="above"]')).toBeVisible();
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 3");
  await row.getByTestId("simulation-input").fill("0.05");
  await row.getByTestId("simulation-input").press("Tab");
  await expect(row.locator('[data-direction="below"]')).toBeVisible();
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 4");
  await row.getByTestId("simulation-scan-open").click();
  await page.getByTestId("simulation-scan-min").fill("0.05");
  await page.getByTestId("simulation-scan-max").fill("0.15");
  await page.getByTestId("simulation-scan-count").fill("3");
  await page.getByTestId("simulation-scan-run").click();
  await expect(page.getByTestId("simulation-scan-toggle")).toHaveCount(3, { timeout: 60_000 });
  await expect(page.getByTestId("simulation-scan-results")).toContainText("Below default");
  await expect(page.getByTestId("simulation-scan-results")).toContainText("Above default");
  await expect(page.getByTestId("simulation-scan-default")).toContainText("0.1");
  await page.getByTestId("simulation-scan-toggle").first().uncheck();
  await page.screenshot({ path: "test-results/simulation-scan.png" });
  await page.getByTestId("simulation-scan-clear").click();
  await expect(page.getByTestId("simulation-scan-results")).toHaveCount(0);
  await expect(page.getByTestId("simulation-series-toggle")).toHaveCount(1);
});

test("Enter in either time field reruns the current simulation", async ({ page }) => {
  await paste(page, decay);
  const count = page.getByTestId("simulation-run-count");
  await expect(count).toHaveText("Run 1", { timeout: 60_000 });
  const start = page.getByTestId("simulation-start");
  const end = page.getByTestId("simulation-end");
  await end.fill("5");
  await end.press("Enter");
  await expect(count).toHaveText("Run 2");
  await start.fill("1");
  await start.press("Enter");
  await expect(count).toHaveText("Run 3");
  await expect(page.getByTestId("simulation-time-slider")).toHaveAttribute("min", "1");
  await expect(page.getByTestId("simulation-time-slider")).toHaveAttribute("max", "5");
  await start.press("Enter");
  await expect(count).toHaveText("Run 4");
  await end.fill("0");
  await end.press("Enter");
  await expect(page.getByTestId("simulation-run")).toBeDisabled();
  await expect(count).toHaveText("Run 4");
});
