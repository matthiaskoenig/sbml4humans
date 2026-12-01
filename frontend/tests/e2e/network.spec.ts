import { mockExample, mockAnnotations } from "./browserFixtures";
import { expect, test, type Page } from "./test";
import { readFileSync } from "node:fs";

import { search } from "./helpers";

// Exercise the GPU viewer in the regular CI suite as well as the focused network suite.
test.use({
  launchOptions: {
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});

const report = JSON.parse(
  readFileSync(new URL("../fixtures/repressilator.json", import.meta.url), "utf8"),
);
const validation = JSON.parse(
  readFileSync(new URL("../fixtures/validation-repressilator.json", import.meta.url), "utf8"),
);
const model = Object.values(report.reports)[0] as {
  report: { models: { pk: string; listOfSpecies: { pk: string; id: string }[] }[] };
};
const species = model.report.models[0]!.listOfSpecies[0]!;

async function filterObjects(page: Page, text: string): Promise<void> {
  await search(page, text);
  await page.getByTestId("search-input").press("Escape");
}

test("splits eligible cofactors only after confirmation and merges in place", async ({ page }) => {
  await page.goto(`/examples/BIOMD0000000012?view=network&pk=${encodeURIComponent(species.pk)}`);
  await expect(page.getByTestId("network-status")).toHaveCount(0, { timeout: 30_000 });
  const count = page.getByTestId("network-counts");
  await expect(count).toHaveText("18 objects · 18 links");
  const canvas = page.getByTestId("network-canvas").locator("canvas");
  await expect(canvas).toBeVisible();
  const originalCanvas = await canvas.elementHandle();
  await page.getByTestId("network-cofactors-toggle").click();
  await page.getByTestId("network-currency-preset").fill(`id:${species.id}`);
  await expect(count).toHaveText("18 objects · 18 links");
  await expect(page.getByTestId("network-cofactor-split-suggested")).toHaveText(
    "Split 1 suggested",
  );
  await page.getByTestId("network-cofactor-split-suggested").click();
  await expect(count).toHaveText("20 objects · 18 links");
  await page.keyboard.press("Escape");
  await page.getByTestId("network-objects-toggle").click();
  const clones = page.getByTestId("network-object").and(page.locator(`[data-pk="${species.pk}"]`));
  await expect(clones).toHaveCount(3);
  await clones.last().click();
  await expect(page.getByTestId("inspector")).toContainText(species.id);
  expect(
    new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("pk"),
  ).toBe(species.pk);
  await page.getByTestId("network-relationships").click();
  await expect(page.getByTestId("network-cofactor-selected")).toHaveText("Merge cofactor");
  await page.getByTestId("network-cofactor-selected").click();
  await expect(count).toHaveText("18 objects · 18 links");
  await expect(clones).toHaveCount(1);
  expect(await canvas.evaluate((current, original) => current === original, originalCanvas)).toBe(
    true,
  );
});

test("complete graph includes the SBML document and every model definition", async ({ page }) => {
  const response = JSON.parse(
    readFileSync(new URL("../fixtures/model_definitions.json", import.meta.url), "utf8"),
  );
  await mockExample(page, "model_definitions", response);
  await page.goto("/examples/model_definitions?view=network&network=all");
  await page.getByTestId("network-objects-toggle").click();
  await filterObjects(page, "SBMLDocument");
  await expect(page.getByTestId("network-object")).toHaveCount(1);
  await filterObjects(page, "Model");
  await expect(page.getByTestId("network-object").filter({ hasText: "m1" })).toBeVisible();
});

test.beforeEach(async ({ page }) => {
  await mockExample(page, "BIOMD0000000012", report, validation);
  await mockAnnotations(page, (resource) => ({
    resource,
    collection: resource.includes("SBO:")
      ? { prefix: "sbo" }
      : resource.includes("uniprot/")
        ? { prefix: "uniprot" }
        : null,
    ontology: resource.includes("SBO:") ? { ontology: "sbo", label: "polypeptide chain" } : null,
    uniprot: resource.includes("uniprot/P03023") ? { name: "Lactose operon repressor" } : null,
    errors: [],
    warnings: [],
  }));
});

test("renders Cosmos and shares selection with the existing inspector and tables", async ({
  page,
}) => {
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  let reports = 0;
  page.on("request", (request) => {
    if (request.url().includes("data/fixture-model-")) reports++;
  });
  await page.goto("/examples/BIOMD0000000012?view=network");
  await expect(page.getByTestId("network-view")).toBeVisible();
  await expect(page.getByTestId("network-view").getByTestId("network-toolbar")).toBeVisible();
  await expect(page.getByTestId("network-counts")).toHaveText("18 objects · 18 links");
  await expect(page.getByTestId("network-status")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId("network-canvas").locator("canvas")).toBeVisible();
  await page.screenshot({ path: "test-results/network-light.png" });
  await page.getByTestId("network-objects-toggle").click();
  await filterObjects(page, species.id);
  await page.getByTestId("network-object").filter({ hasText: species.id }).first().click();
  await expect
    .poll(() =>
      new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("pk"),
    )
    .toBe(species.pk);
  await expect(page.getByTestId("inspector")).toContainText(species.id);
  await page.getByTestId("inspector-close").click();
  await expect(page.getByTestId("inspector")).toHaveCount(0);
  const canvas = await page.getByTestId("network-canvas").boundingBox();
  await page.mouse.move(canvas!.x + canvas!.width / 2, canvas!.y + canvas!.height / 2);
  // Picking reads a GPU frame after the pointer moves and the inspector resizes the canvas.
  await page.evaluate(
    "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  );
  await page.getByTestId("network-canvas").screenshot({ path: "test-results/network-picking.png" });
  await page.mouse.click(canvas!.x + canvas!.width / 2, canvas!.y + canvas!.height / 2);
  await expect(page.getByTestId("inspector")).toContainText(species.id);
  await page.getByTestId("view-tables").click();
  await expect(page.getByTestId("inspector")).toContainText(species.id);
  await page.getByTestId("view-network").click();
  await expect(page.getByTestId("network-view")).toBeVisible();
  await expect(page.getByTestId("network-status")).toHaveCount(0, { timeout: 30_000 });
  expect(
    new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("pk"),
  ).toBe(species.pk);
  expect(reports).toBe(1);
  expect(failures).toEqual([]);
});

test("changes projections and styles without losing selection", async ({ page }) => {
  await page.goto(`/examples/BIOMD0000000012?view=network&pk=${encodeURIComponent(species.pk)}`);
  await expect(page.getByTestId("network-view")).toBeVisible();
  await page.getByTestId("network-kind").selectOption("kinetic");
  await expect(page.getByTestId("network-counts")).not.toHaveText("18 objects · 18 links");
  await expect(page.getByTestId("network-status")).toHaveCount(0, { timeout: 30_000 });
  await page.getByRole("combobox", { name: "network style", exact: true }).selectOption("dark");
  await expect(page.getByTestId("network-canvas")).toHaveCSS("background-color", "rgb(23, 33, 43)");
  await page.getByTestId("network-labels").uncheck();
  await expect(page.getByTestId("inspector")).toContainText(species.id);
  expect(
    new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("pk"),
  ).toBe(species.pk);
  await page.getByTestId("view-tables").click();
  await page.getByTestId("view-network").click();
  await expect(page.getByTestId("network-kind")).toHaveValue("kinetic");
  await page.getByRole("combobox", { name: "network style", exact: true }).selectOption("dark");
  await page.getByTestId("network-labels").uncheck();
  await expect(page.getByTestId("network-status")).toHaveCount(0, { timeout: 30_000 });
  await page.screenshot({ path: "test-results/network-dark.png" });
});

test("distinguishes kinetic node types in the legend in both themes", async ({ page }) => {
  await page.goto("/examples/assignment%20(assignment.xml)?view=network&network=kinetic");
  await expect(page.getByTestId("network-canvas").locator("canvas")).toBeVisible();
  await expect(page.getByTestId("network-status")).toHaveCount(0, { timeout: 30_000 });

  const legend = page.getByTestId("network-legend");
  const types = ["Parameter", "AssignmentRule", "RateRule", "InitialAssignment"];
  const swatches = async () => {
    const glyphs = types.map((type) => legend.getByText(type, { exact: true }).locator("path"));
    return Promise.all(
      glyphs.map(async (glyph) => ({
        shape: await glyph.getAttribute("d"),
        fill: await glyph.getAttribute("fill"),
      })),
    );
  };
  await expect(legend.getByText("Species", { exact: true })).toHaveCount(0);
  const dark = await swatches();
  expect(new Set(dark.map(({ shape }) => shape)).size).toBe(types.length);
  expect(new Set(dark.map(({ fill }) => fill)).size).toBe(types.length);

  await page.getByRole("combobox", { name: "network style", exact: true }).selectOption("light");
  const light = await swatches();
  expect(light.map(({ shape }) => shape)).toEqual(dark.map(({ shape }) => shape));
  expect(light.map(({ fill }) => fill)).not.toEqual(dark.map(({ fill }) => fill));
  expect(new Set(light.map(({ fill }) => fill)).size).toBe(types.length);

  await page.getByTestId("network-canvas").press("n");
  await expect(page.getByTestId("network-keyboard-object")).toContainText("Parameter");
});

test("keeps inspection available when WebGL cannot start", async ({ page }) => {
  await page.addInitScript({
    content: `
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type, ...args) {
      if (type === "webgl2") return null;
      return Reflect.apply(getContext, this, [type, ...args]);
    };
  `,
  });
  await page.goto("/examples/BIOMD0000000012?view=network");
  await expect(page.getByTestId("network-status")).toContainText("Network drawing unavailable", {
    timeout: 30_000,
  });
  await filterObjects(page, species.id);
  await page.locator(`[data-testid=network-object][data-pk=${JSON.stringify(species.pk)}]`).click();
  await expect(page.getByTestId("inspector")).toContainText(species.id);
});

test("resolved graph labels share the report annotation cache", async ({ page }) => {
  let requests = 0;
  page.on("request", (request) => {
    if (request.url().includes("rest.uniprot.org/uniprotkb/P03023.json")) requests++;
  });
  await page.goto("/examples/BIOMD0000000012?view=network");
  await page.getByTestId("network-objects-toggle").click();
  await filterObjects(page, "PX");
  await page.locator(`[data-testid=network-object][data-pk=${JSON.stringify(species.pk)}]`).click();
  await expect(page.getByTestId("inspector")).toContainText("Lactose operon repressor");
  await page.getByTestId("network-label-source").selectOption("annotation");
  await expect(
    page
      .getByTestId("viewer-labels")
      .locator("text")
      .filter({ hasText: "Lactose operon repressor" }),
  ).toBeVisible();
  await page.getByTestId("view-tables").click();
  await expect(page.getByTestId("inspector")).toContainText("Lactose operon repressor");
  await page.getByTestId("view-network").click();
  await page.getByTestId("network-label-source").selectOption("annotation");
  await expect(
    page
      .getByTestId("viewer-labels")
      .locator("text")
      .filter({ hasText: "Lactose operon repressor" }),
  ).toBeVisible();
  expect(requests).toBe(1);
  if (await page.getByTestId("global-search-results").isVisible())
    await page.getByTestId("search-input").press("Escape");
  await page.getByTestId("network-objects-toggle").click();
  await page.getByTestId("network-fit").click();
  await expect(
    page
      .getByTestId("viewer-labels")
      .locator("text")
      .filter({ hasText: "Lactose operon repressor" }),
  ).toBeVisible();
  await page.screenshot({ path: "test-results/network-metadata.png" });
});

test("complete graph opens archive boundary objects in their own report entry", async ({
  page,
}) => {
  const response = JSON.parse(
    readFileSync(new URL("../fixtures/comp_models.json", import.meta.url), "utf8"),
  );
  const entries = Object.entries(response.reports) as [
    string,
    {
      report: { linkGraph: { edges: { source: string; target: string; targetEntry?: string }[] } };
    },
  ][];
  const source = entries.find(([location, value]) =>
    value.report.linkGraph.edges.some((edge) => edge.targetEntry && edge.targetEntry !== location),
  )!;
  const edge = source[1].report.linkGraph.edges.find(
    (edge) => edge.targetEntry && edge.targetEntry !== source[0],
  )!;
  await mockExample(page, "comp_models", response);
  await page.goto(
    `/examples/comp_models?view=network&network=all&entry=${encodeURIComponent(source[0])}`,
  );
  await page.getByTestId("network-objects-toggle").click();
  const target = page.locator(
    `[data-testid="network-object"][data-pk=${JSON.stringify(edge.target)}][data-entry=${JSON.stringify(edge.targetEntry)}]`,
  );
  await expect(target).toBeVisible();
  await target.click();
  await expect
    .poll(() =>
      new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get(
        "entry",
      ),
    )
    .toBe(edge.targetEntry);
  await expect
    .poll(() =>
      new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("pk"),
    )
    .toBe(edge.target);
  await expect(page.getByTestId("inspector")).toBeVisible();
});

test("defaults to Force directed and offers biological force layout and spacing", async ({
  page,
}) => {
  await page.goto("/examples/BIOMD0000000012?view=network&network=all");
  await expect(page.getByTestId("network-counts")).toHaveText("79 objects · 162 links");
  await expect(page.getByTestId("network-status")).toHaveCount(0, { timeout: 30000 });
  const layout = page.getByTestId("network-layout");
  await expect(layout).toHaveValue("force");
  await layout.selectOption("biological");
  await expect(layout).toHaveValue("biological");
  await expect(page.getByTestId("network-status")).toHaveCount(0, { timeout: 30000 });
  await expect(page.getByTestId("network-counts")).toHaveText("79 objects · 162 links");
  await page.getByRole("combobox", { name: "network spacing", exact: true }).selectOption("1.4");
  await expect(page.getByTestId("network-status")).toHaveCount(0, { timeout: 30000 });
  await expect(page.getByTestId("viewer-labels").locator("text").first()).toBeVisible();
  await page.screenshot({ path: "test-results/network-complete.png" });
});

test("clears old GPU objects when switching to an empty model and can switch back", async ({
  page,
}) => {
  const response = JSON.parse(
    readFileSync(new URL("../fixtures/fan_out.json", import.meta.url), "utf8"),
  );
  await mockExample(page, "fan_out", response);
  await page.goto("/examples/fan_out?view=network&network=kinetic");
  await expect(page.getByTestId("network-canvas").locator("canvas")).toBeVisible();
  await page.getByTestId("model-select").selectOption("d0");
  await expect(page.getByTestId("network-empty")).toBeVisible();
  await expect(page.getByTestId("network-canvas").locator("canvas")).not.toBeVisible();
  await page.getByTestId("model-select").selectOption("m");
  await expect(page.getByTestId("network-empty")).toHaveCount(0);
  await expect(page.getByTestId("network-status")).toHaveCount(0, { timeout: 30000 });
  await expect(page.getByTestId("network-canvas").locator("canvas")).toBeVisible();
});

test("drags one glyph, preserves its position and keeps background panning", async ({ page }) => {
  const pk = species.pk;
  const reaction = "BIOMD0000000012/Reaction:Reaction7";
  await page.goto(`/examples/BIOMD0000000012?view=network&pk=${encodeURIComponent(pk)}`);
  const canvas = page.getByTestId("network-canvas").locator("canvas");
  await expect(canvas).toBeVisible();
  await expect(page.getByTestId("network-status")).toHaveCount(0);
  await canvas.evaluate((element) => element.setAttribute("data-original-canvas", "true"));
  await page.getByTestId("network-locate").click();

  const frame = () =>
    page.evaluate(
      "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
    );
  const label = (id: string) =>
    page
      .getByTestId("viewer-labels")
      .locator(`text[data-entity=${JSON.stringify(id)}]`)
      .evaluate((element) => ({
        x: Number(element.getAttribute("x")),
        y: Number(element.getAttribute("y")),
      }));
  const bounds = (await canvas.boundingBox())!;
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await frame();
  const before = await label(pk);
  const anchor = await label(reaction);

  await page.mouse.down();
  await page.mouse.move(x + 70, y + 40, { steps: 8 });
  await page.mouse.up();
  await frame();
  const moved = await label(pk);
  expect(moved.x - before.x).toBeCloseTo(70, 0);
  expect(moved.y - before.y).toBeCloseTo(40, 0);
  expect(await label(reaction)).toEqual(anchor);

  await page.mouse.down();
  await page.mouse.move(x + 105, y + 75, { steps: 5 });
  await frame();
  expect(await label(pk)).not.toEqual(moved);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect.poll(() => label(pk)).toEqual(moved);

  await page
    .getByTestId("inspector")
    .locator(`[data-testid=element-link][data-pk=${JSON.stringify(reaction)}]`)
    .first()
    .click();
  await expect(page.getByTestId("inspector-id")).toHaveText("Reaction7");
  await page.mouse.move(x + 70, y + 40);
  await frame();
  await page.mouse.click(x + 70, y + 40);
  await expect(page.getByTestId("inspector-id")).toHaveText(species.id);

  await page.setViewportSize({ width: 1440, height: 1000 });
  const afterResize = (await canvas.boundingBox())!;
  // The renderer recenters the camera on resize before publishing its new label positions.
  const horizontalShift = (afterResize.width - bounds.width) / 2;
  const verticalShift = (afterResize.height - bounds.height) / 2;
  await expect.poll(async () => (await label(pk)).x).toBeCloseTo(moved.x + horizontalShift, 0);
  await expect.poll(async () => (await label(pk)).y).toBeCloseTo(moved.y + verticalShift, 0);
  const resized = await label(pk);
  const resizedAnchor = await label(reaction);
  expect(resized.x - resizedAnchor.x).toBeCloseTo(moved.x - anchor.x, 0);
  expect(resized.y - resizedAnchor.y).toBeCloseTo(moved.y - anchor.y, 0);
  await expect(canvas).toHaveAttribute("data-original-canvas", "true");

  await page.mouse.move(afterResize.x + 30, afterResize.y + 30);
  await page.mouse.down();
  await page.mouse.move(afterResize.x + 70, afterResize.y + 56, { steps: 6 });
  await page.mouse.up();
  await frame();
  const panned = await label(pk);
  expect(panned.x - resized.x).toBeCloseTo(40, 0);
  expect(panned.y - resized.y).toBeCloseTo(26, 0);
});

test("an optional search filter dims the graph in place and leaves dimmed nodes pickable", async ({
  page,
}) => {
  const pk = JSON.stringify(species.pk);
  await page.goto(`/examples/BIOMD0000000012?view=network&pk=${encodeURIComponent(species.pk)}`);
  const canvas = page.getByTestId("network-canvas").locator("canvas");
  await expect(canvas).toBeVisible();
  await expect(page.getByTestId("network-status")).toHaveCount(0);
  await page.getByTestId("network-locate").click();
  await page.getByTestId("inspector-close").click();
  await expect
    .poll(() =>
      new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("pk"),
    )
    .toBeNull();
  await canvas.evaluate((element) => element.setAttribute("data-original-canvas", "true"));

  const labels = page.getByTestId("viewer-labels");
  const target = labels.locator(`text[data-entity=${pk}]`);
  await expect(target).toBeVisible();
  const bounds = (await canvas.boundingBox())!;
  const x = Math.round(bounds.x + bounds.width / 2);
  const y = Math.round(bounds.y + bounds.height / 2);
  const clip = { x: x - 4, y: y - 4, width: 8, height: 8 };
  await page.mouse.move(0, 0);
  const original = await page.screenshot({ clip });

  await filterObjects(page, "nonesuch-filter-identifier");
  expect((await page.screenshot({ clip })).equals(original)).toBe(true);
  const filter = page.getByTestId("search-filter-toggle");
  await filter.click();
  await expect(filter).toHaveAttribute("aria-pressed", "true");
  await expect(labels.locator("text")).toHaveCount(0);
  expect((await page.screenshot({ clip })).equals(original)).toBe(false);

  await filter.click();
  await expect(filter).toHaveAttribute("aria-pressed", "false");
  await expect(target).toBeVisible();
  expect((await page.screenshot({ clip })).equals(original)).toBe(true);
  await expect(canvas).toHaveAttribute("data-original-canvas", "true");

  await filter.click();
  await expect(labels.locator("text")).toHaveCount(0);
  await page.mouse.move(x, y);
  await page.mouse.down();
  try {
    await expect(page.getByTestId("inspector-id")).toHaveText(species.id);
  } finally {
    await page.mouse.up();
  }
  await expect(filter).toHaveAttribute("aria-pressed", "true");
  await expect(canvas).toHaveAttribute("data-original-canvas", "true");
});

test("focuses declared relationships and reversibly folds the selected compartment view", async ({
  page,
}) => {
  await page.goto(`/examples/BIOMD0000000012?view=network&pk=${encodeURIComponent(species.pk)}`);
  const counts = page.getByTestId("network-counts");
  const ready = () => expect(page.getByTestId("network-status")).toHaveCount(0);
  await ready();
  await expect(counts).toHaveText("18 objects · 18 links");
  const focus = async (mode: string) => {
    await page.getByTestId("network-relationships").click();
    await page
      .getByTestId("network-relationship-action")
      .and(page.locator(`[data-mode=${JSON.stringify(mode)}]`))
      .click();
    await ready();
  };
  await focus("producers");
  await expect(page.getByTestId("network-scope")).toContainText("Producers of LacI protein");
  await expect(page.getByTestId("network-scope")).toContainText("2 / 18 objects");
  expect(
    new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("pk"),
  ).toBe(species.pk);
  await focus("one-hop");
  await expect(page.getByTestId("network-scope")).toContainText("4 / 18 objects");
  await focus("two-hop");
  await expect(page.getByTestId("network-scope")).toContainText("2-hop neighborhood");
  await page.getByTestId("network-scope-reset").click();
  await ready();
  await expect(counts).toHaveText("18 objects · 18 links");

  await page.getByTestId("network-groups-toggle").click();
  const cell = page.getByRole("button", { name: "Compartment cell, 18 objects" });
  await expect(cell).toHaveAttribute("aria-expanded", "true");
  await cell.click();
  await ready();
  await expect(cell).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("network-scope")).toContainText("1 / 18 objects");
  await page.getByTestId("network-reveal").click();
  await ready();
  await expect(cell).toHaveAttribute("aria-expanded", "true");
  await expect(counts).toHaveText("18 objects · 18 links");
  expect(
    new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("pk"),
  ).toBe(species.pk);
});

test("reveals an object outside a scoped graph in one step", async ({ page }) => {
  const parameter = "BIOMD0000000012/Parameter:eff";
  await page.goto(`/examples/BIOMD0000000012?view=network&pk=${encodeURIComponent(species.pk)}`);
  const canvas = page.getByTestId("network-canvas").locator("canvas");
  await expect(canvas).toBeVisible();
  const originalCanvas = await canvas.elementHandle();
  await page.getByTestId("network-relationships").click();
  await page
    .getByTestId("network-relationship-action")
    .and(page.locator('[data-mode="producers"]'))
    .click();
  await expect(page.getByTestId("network-scope")).toContainText("Producers of LacI protein");
  await expect(page.getByTestId("network-status")).toHaveCount(0);

  await search(page, "eff");
  await page
    .getByTestId("global-search-result")
    .and(page.locator(`[data-kind="element"][data-pk=${JSON.stringify(parameter)}]`))
    .click();
  await expect(page.getByTestId("inspector-id")).toHaveText("eff");
  await page.getByTestId("network-reveal").click();

  await expect(page.getByTestId("network-kind")).toHaveValue("kinetic");
  await expect(page.getByTestId("network-status")).toHaveCount(0);
  await expect(page.getByTestId("network-scope")).toHaveCount(0);
  await expect(page.getByTestId("network-selection-notice")).toHaveCount(0);
  await expect(page.getByTestId("network-locate")).toBeEnabled();
  await expect(page.getByTestId("inspector-id")).toHaveText("eff");
  expect(await canvas.evaluate((current, original) => current === original, originalCanvas)).toBe(
    true,
  );
});

test("keeps browser shortcuts available while the graph has focus", async ({ page }) => {
  await page.goto("/examples/BIOMD0000000012?view=network");
  const stage = page.getByTestId("network-canvas");
  await expect(stage.locator("canvas")).toBeVisible();
  await expect(page.getByTestId("network-status")).toHaveCount(0);
  await stage.evaluate((element) => {
    element.ownerDocument.addEventListener("keydown", (event) => {
      if (event.target !== element || ["Control", "Meta", "Alt", "Shift"].includes(event.key))
        return;
      element.setAttribute("data-key-prevented", String(event.defaultPrevented));
    });
  });
  for (const [shortcut, prevented] of [
    ["Control+f", false],
    ["Control+-", false],
    ["Meta+f", false],
    ["Alt+f", false],
    ["f", true],
    ["+", true],
    ["=", true],
    ["-", true],
  ] as const) {
    await stage.evaluate((element) => element.removeAttribute("data-key-prevented"));
    await stage.press(shortcut);
    await expect(stage, shortcut).toHaveAttribute("data-key-prevented", String(prevented));
  }
});

test("reveals a parameter in the smallest graph and supports keyboard pan and selection", async ({
  page,
}) => {
  const parameter = "BIOMD0000000012/Parameter:eff";
  await page.goto(`/examples/BIOMD0000000012?view=network&pk=${encodeURIComponent(parameter)}`);
  await page.getByTestId("network-reveal").click();
  await expect(page.getByTestId("network-kind")).toHaveValue("kinetic");
  await expect(page.getByTestId("network-status")).toHaveCount(0);
  expect(
    new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("pk"),
  ).toBe(parameter);
  await expect(page.getByTestId("inspector-id")).toHaveText("eff");

  const stage = page.getByTestId("network-canvas");
  const label = page
    .getByTestId("viewer-labels")
    .locator(`text[data-entity=${JSON.stringify(parameter)}]`);
  await expect(label).toBeVisible();
  const originalX = Number(await label.getAttribute("x"));
  await stage.press("ArrowRight");
  await expect
    .poll(async () => Number(await label.getAttribute("x")))
    .toBeCloseTo(originalX + 40, 0);
  const originalY = Number(await label.getAttribute("y"));
  await stage.press("Shift+ArrowUp");
  await expect
    .poll(async () => Number(await label.getAttribute("y")))
    .toBeCloseTo(originalY - 8, 0);
  await stage.press("n");
  await expect(page.getByTestId("network-keyboard-object")).toContainText("Enter to inspect");
  await stage.press("Enter");
  await expect
    .poll(() =>
      new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("pk"),
    )
    .not.toBe(parameter);
});

test("pressing a draggable glyph updates every dashboard panel before release", async ({
  page,
}) => {
  const pk = species.pk;
  const target = JSON.stringify(pk);
  const other = JSON.stringify(model.report.models[0]!.listOfSpecies[1]!.pk);
  await page.goto(`/examples/BIOMD0000000012?pk=${encodeURIComponent(pk)}`);
  const canvas = page.getByTestId("network-canvas").locator("canvas");
  await expect(canvas).toBeVisible();
  await expect(page.getByTestId("network-status")).toHaveCount(0);
  await canvas.evaluate((element) => element.setAttribute("data-original-canvas", "true"));
  await page.getByTestId("network-locate").click();

  const tables = page.getByTestId("workspace-tables");
  await tables.locator(`tr[data-pk=${other}]`).press("Enter");
  await expect(page.getByTestId("inspector-id")).not.toHaveText(species.id);
  const bounds = (await canvas.boundingBox())!;
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  try {
    await expect
      .poll(() =>
        new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("pk"),
      )
      .toBe(pk);
    await expect(page.getByTestId("inspector-id")).toHaveText(species.id);
    await expect(tables.locator(`tr[data-pk=${target}]`)).toHaveAttribute("aria-selected", "true");
    const symbol = page
      .getByTestId("equations-view")
      .locator(`[data-equation-of=${target}] .katex [data-pk=${target}]`)
      .first();
    await expect(symbol).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await page.mouse.move(x + 60, y + 35, { steps: 5 });
  } finally {
    await page.mouse.up();
  }
  await expect(canvas).toHaveAttribute("data-original-canvas", "true");
  expect(
    new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("pk"),
  ).toBe(pk);
});

test("reuses the source worker while rapid projection changes settle on the latest graph", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    const observed = { sourcePosts: 0 };
    Object.assign(window, { networkWork: observed });
    window.Worker = new Proxy(NativeWorker, {
      construct(Target, args: ConstructorParameters<typeof Worker>) {
        const worker = new Target(...args);
        if (String(args[0]).includes("network-worker")) {
          const post = worker.postMessage.bind(worker);
          worker.postMessage = (
            message: { reports?: Uint8Array },
            transfer?: Transferable[] | StructuredSerializeOptions,
          ) => {
            if (message.reports) observed.sourcePosts++;
            if (Array.isArray(transfer)) post(message, transfer);
            else post(message, transfer);
          };
        }
        return worker;
      },
    });
  });
  await page.goto(`/examples/BIOMD0000000012?view=network&pk=${encodeURIComponent(species.pk)}`);
  await expect(page.getByTestId("network-counts")).toHaveText("18 objects · 18 links");
  for (const kind of ["kinetic", "all", "base", "kinetic", "all"])
    await page.getByTestId("network-kind").selectOption(kind);
  await expect(page.getByTestId("network-status")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId("network-counts")).toHaveText("79 objects · 162 links");
  await expect(page.getByTestId("inspector")).toContainText(species.id);
  expect(
    await page.evaluate(
      () => (window as unknown as { networkWork: { sourcePosts: number } }).networkWork.sourcePosts,
    ),
  ).toBe(1);
});
