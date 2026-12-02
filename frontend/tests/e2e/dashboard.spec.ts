import { mockExample, mockAnnotations } from "./browserFixtures";
import { readFileSync } from "node:fs";

import { expect, test, type Locator, type Page } from "./test";

import { query, search } from "./helpers";

test.use({
  launchOptions: {
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});

const EXAMPLE = "BIOMD0000000012";
const PATH = `/examples/${EXAMPLE}`;

interface FixtureEquation {
  variable: string;
  lhs: string;
  lines: string[];
  origin: string;
}

interface FixtureResponse {
  reports: Record<
    string,
    {
      report: {
        document: { pk: string };
        models: {
          pk: string;
          listOfCompartments: { pk: string; id: string }[];
          listOfSpecies: unknown[];
          listOfReactions: unknown[];
        }[];
        linkGraph: {
          nodes: Record<string, unknown>;
          edges: { source: string; target: string; kind: string }[];
        };
        odeSystem: { odes: FixtureEquation[]; reactions: FixtureEquation[] };
      };
    }
  >;
}

const report = JSON.parse(
  readFileSync(new URL("../fixtures/repressilator.json", import.meta.url), "utf8"),
) as FixtureResponse;
const validation = JSON.parse(
  readFileSync(new URL("../fixtures/validation-repressilator.json", import.meta.url), "utf8"),
);
const speciesPk = (id: string) => `${EXAMPLE}/Species:${id}`;
const chainSpecies = (index: number) => `stressS${index}`;
const chainReaction = (index: number) => `stressR${index}`;
const chainReactionPk = (index: number) => `${EXAMPLE}/Reaction:${chainReaction(index)}`;

/** Extend the repressilator through one species with a connected, synthetic reaction chain. */
function connectedReport(length: number): FixtureResponse {
  const response = structuredClone(report);
  const entry = Object.values(response.reports)[0]!.report;
  const model = entry.models[0]!;
  const graph = entry.linkGraph;
  const system = entry.odeSystem;
  const compartment = model.listOfCompartments[0]!;
  const symbol = (pk: string, latex: string) => `\\htmlData{pk=${pk}}{${latex}}`;
  const rateSymbol = (i: number) => symbol(chainReactionPk(i), `v_{\\mathrm{${chainReaction(i)}}}`);

  function addNode(pk: string, sbmlType: string, id?: string): void {
    graph.nodes[pk] = { pk, sbmlType, id, model: model.pk };
  }

  function participation(
    reaction: string,
    kind: "reactant" | "product",
    id: string,
    species: string,
  ) {
    const pk = `${EXAMPLE}/SpeciesReference:${id}`;
    addNode(pk, "SpeciesReference", id);
    graph.edges.push(
      { source: reaction, target: pk, kind },
      { source: pk, target: speciesPk(species), kind },
    );
    return { pk, id, sbmlType: "SpeciesReference", species, stoichiometry: 1, constant: true };
  }

  const anchor = "PX";
  const anchorEquation = system.odes.find((equation) => equation.variable === speciesPk(anchor))!;
  anchorEquation.lines.push(`- ${rateSymbol(0)}`);
  for (let i = 0; i < length; i++) {
    const source = i === 0 ? anchor : chainSpecies(i - 1);
    const id = chainSpecies(i);
    const pk = speciesPk(id);
    const reactionId = chainReaction(i);
    const reactionPk = chainReactionPk(i);
    const lawPk = `${EXAMPLE}/KineticLaw:${reactionId}`;

    model.listOfSpecies.push({
      pk,
      id,
      sbmlType: "Species",
      compartment: compartment.id,
      initialAmount: 0,
    });
    addNode(pk, "Species", id);
    addNode(reactionPk, "Reaction", reactionId);
    addNode(lawPk, "KineticLaw");
    graph.edges.push(
      { source: pk, target: compartment.pk, kind: "compartment" },
      { source: reactionPk, target: lawPk, kind: "kineticLaw" },
      { source: lawPk, target: speciesPk(source), kind: "math" },
    );
    model.listOfReactions.push({
      pk: reactionPk,
      id: reactionId,
      sbmlType: "Reaction",
      reversible: false,
      equation: `${source} ➞ ${id}`,
      listOfReactants: [participation(reactionPk, "reactant", `${reactionId}In`, source)],
      listOfProducts: [participation(reactionPk, "product", `${reactionId}Out`, id)],
      kineticLaw: { pk: lawPk, sbmlType: "KineticLaw", math: { formula: source } },
    });
    system.reactions.push({
      lhs: rateSymbol(i),
      lines: [symbol(speciesPk(source), `\\mathrm{${source}}`)],
      variable: reactionPk,
      origin: "reaction",
    });
    const influx = rateSymbol(i);
    const change =
      i + 1 < length
        ? `${influx} - ${rateSymbol(i + 1)}`
        : `\\underbrace{${influx}}_{\\mathrm{terminalFlux}}`;
    system.odes.push({
      lhs: `\\frac{\\mathrm{d}\\,${symbol(pk, `\\mathrm{${id}}`)}}{\\mathrm{d}t}`,
      lines: [change],
      variable: pk,
      origin: "reactions",
    });
  }
  return response;
}

test.beforeEach(async ({ page }) => {
  await mockExample(page, EXAMPLE, report, validation);
  await mockAnnotations(page, (resource) => ({ resource, errors: [], warnings: [] }));
});

async function waitForGraph(page: Page): Promise<Locator> {
  const canvas = page.getByTestId("network-canvas").locator("canvas");
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("network-status")).toHaveCount(0);
  return canvas;
}

function tableRow(page: Page, pk: string): Locator {
  return page.getByTestId("workspace-tables").locator(`tr[data-pk=${JSON.stringify(pk)}]`);
}

function equationSymbol(page: Page, pk: string): Locator {
  const key = JSON.stringify(pk);
  return page
    .getByTestId("equations-view")
    .locator(`[data-equation-of=${key}] .katex [data-pk=${key}]`)
    .first();
}

function networkObject(page: Page, pk: string): Locator {
  return page.locator(`[data-testid=network-object][data-pk=${JSON.stringify(pk)}]`);
}

function globalHit(page: Page, kind: "element" | "equation", pk: string): Locator {
  return page
    .getByTestId("global-search-results")
    .locator(
      `[data-testid=global-search-result][data-kind=${kind}][data-pk=${JSON.stringify(pk)}]`,
    );
}

async function toggleNetworkObjects(page: Page): Promise<void> {
  await page.getByTestId("network-options").click();
  await page.getByTestId("network-objects-toggle").click();
}

async function openDashboard(page: Page): Promise<Locator> {
  await page.goto(PATH);
  await expect(page.getByTestId("explorer-workspace")).toBeVisible();
  await expect(page.getByTestId("workspace-tables")).toBeVisible();
  await expect(page.getByTestId("equations-view")).toBeVisible();
  return waitForGraph(page);
}

async function rememberCanvas(canvas: Locator): Promise<void> {
  await canvas.evaluate((element) => element.setAttribute("data-e2e-original-canvas", "true"));
}

async function expectNoPageOverflow(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(`({
        horizontal: document.documentElement.scrollWidth > innerWidth,
        vertical: document.documentElement.scrollHeight > innerHeight,
      })`),
    )
    .toEqual({ horizontal: false, vertical: false });
}

async function expectCompactHeader(page: Page): Promise<void> {
  await expect(page.getByTestId("type-bar")).toHaveCount(0);
  await expect(page.locator('input[type="search"]')).toHaveCount(1);
  const bar = page.getByTestId("app-bar");
  const bounds = (await bar.boundingBox())!;
  expect(bounds.height).toBeLessThan(60);
  for (const name of ["search-input", "bar-model", "bar-document", "theme-toggle"]) {
    const action = bar.getByTestId(name);
    await expect(action).toBeVisible();
    const rect = (await action.boundingBox())!;
    expect(rect.x).toBeGreaterThanOrEqual(bounds.x);
    expect(rect.x + rect.width).toBeLessThanOrEqual(bounds.x + bounds.width);
    expect(rect.y).toBeGreaterThanOrEqual(bounds.y);
    expect(rect.y + rect.height).toBeLessThanOrEqual(bounds.y + bounds.height);
  }
}

test("opens the report overview in dark mode and applies theme and projection changes in place", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const canvas = await openDashboard(page);
  await expectCompactHeader(page);
  await expect(page.getByTestId("workspace-panel-details")).toBeVisible();
  await expect(page.getByTestId("workspace-collapse-details")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  const overview = page.getByTestId("report-overview");
  await expect(overview.getByTestId("overview-model-link")).toHaveText(EXAMPLE);
  await expect(overview.getByTestId("overview-document")).toContainText("level");
  await expect(page.getByTestId("inspector-toggle-overview-document")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(page.getByTestId("inspector-toggle-overview-model")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  const overviewSections = await overview
    .locator(
      '[data-testid="inspector-section-overview-document"], [data-testid="inspector-section-overview-model"]',
    )
    .evaluateAll((elements) => elements.map((element) => element.getAttribute("data-testid")));
  expect(overviewSections).toEqual([
    "inspector-section-overview-document",
    "inspector-section-overview-model",
  ]);
  await expect(overview.getByTestId("overview-validation")).toContainText("warnings");
  await expect(overview.getByTestId("notes")).toContainText(/repressilator/i);
  await expect(page.getByTestId("inspector-id")).toHaveCount(0);
  expect(query(page, "pk")).toBeNull();
  await rememberCanvas(canvas);
  const panel = page.getByTestId("workspace-panel-network");
  const heading = panel.locator("header");
  const toolbar = heading.getByTestId("network-toolbar");
  const graph = page.getByTestId("network-canvas");
  await expect(toolbar).toBeVisible();
  await expect(panel.getByTestId("network-view").getByTestId("network-toolbar")).toHaveCount(0);
  const headingBounds = (await heading.boundingBox())!;
  for (const name of [
    "network-kind",
    "network-fit",
    "network-locate",
    "network-options",
    "network-counts",
  ]) {
    const control = toolbar.getByTestId(name);
    await expect(control).toBeVisible();
    const bounds = (await control.boundingBox())!;
    expect(bounds.y).toBeGreaterThanOrEqual(headingBounds.y);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(headingBounds.y + headingBounds.height);
  }
  expect((await graph.boundingBox())!.y).toBeCloseTo(headingBounds.y + headingBounds.height, 0);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(graph).toHaveCSS("background-color", "rgb(23, 33, 43)");
  await expect(page.getByTestId("network-counts")).toHaveText("18 objects · 18 links");
  await expect(page.getByTestId("network-layout")).toBeHidden();
  await expect(page.getByTestId("network-legend")).toHaveCount(0);
  await page.getByTestId("network-options").click();
  await expect(page.getByTestId("network-layout")).toBeVisible();
  const legend = page.getByTestId("network-legend-toggle");
  await legend.check();
  await expect(page.getByTestId("network-legend")).toBeVisible();
  await legend.uncheck();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("network-layout")).toBeHidden();

  const collapse = page.getByTestId("workspace-collapse-network");
  await collapse.click();
  await expect(canvas).toBeHidden();
  await expect(toolbar).toBeVisible();
  await toolbar.getByTestId("network-fit").click();
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute("data-e2e-original-canvas", "true");
  await expectNoPageOverflow(page);
  await page.screenshot({ path: "test-results/dashboard-dark.png" });

  await page.getByTestId("theme-toggle").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(graph).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(canvas).toHaveAttribute("data-e2e-original-canvas", "true");
  await page.screenshot({ path: "test-results/dashboard-light.png" });

  await page.getByTestId("network-kind").selectOption("all");
  await expect(page.getByTestId("network-counts")).toHaveText("79 objects · 162 links");
  await waitForGraph(page);
  expect(query(page, "view")).toBeNull();
  expect(query(page, "network")).toBe("all");
  await expect(page.getByTestId("workspace-tables")).toBeVisible();
  await expect(page.getByTestId("equations-view")).toBeVisible();
  await expect(canvas).toHaveAttribute("data-e2e-original-canvas", "true");
});

test("picking the graph, a table row, and an equation symbol shares one selection", async ({
  page,
}) => {
  const canvas = await openDashboard(page);
  await rememberCanvas(canvas);
  const px = speciesPk("PX");
  const py = speciesPk("PY");
  const pz = speciesPk("PZ");
  await toggleNetworkObjects(page);
  await networkObject(page, px).click();
  await expect(page.getByTestId("inspector-id")).toHaveText("PX");
  await expect(tableRow(page, px)).toHaveAttribute("aria-selected", "true");
  await expect(equationSymbol(page, px)).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  const selectedColor = await tableRow(page, px).evaluate(
    (element) => element.ownerDocument.defaultView!.getComputedStyle(element).backgroundColor,
  );
  await expect(
    page
      .getByTestId("equation-row")
      .filter({ has: page.locator(`[data-testid="equation-lhs"] [data-pk="${px}"]`) })
      .first(),
  ).toHaveCSS("background-color", selectedColor);
  await expect(equationSymbol(page, px)).toHaveCSS("background-color", selectedColor);

  // Centering the graph object in the previous step lets us hit its WebGL glyph directly.
  await page.getByTestId("workspace-clear").click();
  await expect.poll(() => query(page, "pk")).toBeNull();
  await expect(page.getByTestId("report-overview")).toBeVisible();
  await expect(page.getByTestId("inspector-id")).toHaveCount(0);
  const bounds = (await canvas.boundingBox())!;
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.evaluate(
    "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  );
  await page.mouse.click(x, y);
  await expect.poll(() => query(page, "pk")).toBe(px);
  await expect(tableRow(page, px)).toHaveAttribute("aria-selected", "true");
  const details = page.getByTestId("workspace-collapse-details");
  await expect(details).toHaveAttribute("aria-expanded", "true");
  const networkPanel = (await page.getByTestId("workspace-panel-network").boundingBox())!;
  const detailsPanel = (await page.getByTestId("workspace-panel-details").boundingBox())!;
  const tablesPanel = (await page.getByTestId("workspace-panel-tables").boundingBox())!;
  const mathPanel = (await page.getByTestId("workspace-panel-equations").boundingBox())!;
  expect(networkPanel.y).toBeCloseTo(detailsPanel.y, 0);
  expect(networkPanel.y).toBeCloseTo(mathPanel.y, 0);
  expect(networkPanel.y).toBeLessThan(tablesPanel.y);
  expect(detailsPanel.x).toBeLessThan(networkPanel.x);
  expect(networkPanel.x).toBeLessThan(mathPanel.x);
  const simulationPanel = (await page.getByTestId("workspace-panel-simulation").boundingBox())!;
  expect(detailsPanel.height + simulationPanel.height + 4).toBeCloseTo(mathPanel.height, 0);
  await details.click();
  await expect(page.getByTestId("inspector")).toBeHidden();
  await networkObject(page, px).click();
  await expect(page.getByTestId("inspector-id")).toHaveText("PX");
  await expect(details).toHaveAttribute("aria-expanded", "true");

  await page.mouse.move(0, 0);
  const previousFrame = await canvas.screenshot();
  await tableRow(page, py).press("Enter");
  await expect.poll(() => query(page, "pk")).toBe(py);
  await expect(networkObject(page, py)).toHaveAttribute("aria-pressed", "true");
  await expect(equationSymbol(page, py)).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  expect((await canvas.screenshot()).equals(previousFrame)).toBe(false);

  await equationSymbol(page, pz).click();
  await expect.poll(() => query(page, "pk")).toBe(pz);
  await expect(tableRow(page, pz)).toHaveAttribute("aria-selected", "true");
  await expect(networkObject(page, pz)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("network-locate")).toBeEnabled();
  await expect(canvas).toHaveAttribute("data-e2e-original-canvas", "true");
  expect(query(page, "view")).toBeNull();

  await toggleNetworkObjects(page);
  await page.getByTestId("network-fit").click();
  await expect(page.getByTestId("inspector-id")).toHaveText("PZ");
  await page.screenshot({ path: "test-results/dashboard-selected.png" });
});

test("selecting a graph object preserves the color of an unrelated glyph", async ({ page }) => {
  const canvas = await openDashboard(page);
  await tableRow(page, speciesPk("PY")).press("Enter");
  await page.getByTestId("network-locate").click();
  await page.getByTestId("workspace-clear").click();
  await expect.poll(() => query(page, "pk")).toBeNull();

  // Locate centers PY, which has no reaction edge to PX in the reaction graph.
  const bounds = (await canvas.boundingBox())!;
  const clip = {
    x: Math.round(bounds.x + bounds.width / 2) - 4,
    y: Math.round(bounds.y + bounds.height / 2) - 4,
    width: 8,
    height: 8,
  };
  const before = await page.screenshot({ clip });
  await tableRow(page, speciesPk("PX")).press("Enter");
  await expect.poll(() => query(page, "pk")).toBe(speciesPk("PX"));
  const after = await page.screenshot({ clip });
  expect(after.equals(before)).toBe(true);
});

test("opens synchronized panel windows and restores the same graph with Escape", async ({
  page,
}) => {
  const canvas = await openDashboard(page);
  await rememberCanvas(canvas);
  const graph = page.getByTestId("workspace-panel-network");
  const normalGraphWidth = (await graph.boundingBox())!.width;
  for (const name of ["network", "equations"]) {
    const opened = page.waitForEvent("popup");
    await page.getByTestId(`workspace-popout-${name}`).click();
    const popup = await opened;
    await expect(popup.getByTestId(`workspace-panel-${name}`)).toBeVisible();
    await expect(page.getByTestId(`workspace-detached-${name}`)).toBeVisible();
    await tableRow(page, speciesPk("PX")).press("Enter");
    if (name === "network") {
      const remoteCanvas = popup.getByTestId("network-canvas").locator("canvas");
      await expect(remoteCanvas).toHaveAttribute("data-e2e-original-canvas", "true");
      await expect(popup.getByTestId("network-toolbar")).toBeVisible();
      await expect(popup.getByTestId("network-locate")).toBeEnabled();
      await popup.getByTestId("network-options").click();
      await popup.getByTestId("network-objects-toggle").click();
      await popup.getByTestId("network-object").filter({ hasText: "TetR protein" }).click();
      await expect.poll(() => query(page, "pk")).toBe(speciesPk("PY"));
      await expect(page.getByTestId("inspector-id")).toHaveText("PY");
    } else {
      await expect(popup.getByTestId("equations-view")).toBeVisible();
      const symbol = popup
        .getByTestId("equations-odeSystem")
        .locator(`[data-pk="${speciesPk("PY")}"]`)
        .first();
      await symbol.click();
      await expect.poll(() => query(page, "pk")).toBe(speciesPk("PY"));
      await popup.getByRole("button", { name: "Close symbol inspection" }).click();
    }
    // Escape closes the popup on keydown. Release the key in the parent, so press()
    // cannot send keyup (or a second Escape) to a window that has already closed.
    await expect(popup.locator(":popover-open, dialog[open]")).toHaveCount(0);
    await Promise.all([popup.waitForEvent("close"), popup.keyboard.down("Escape")]);
    await page.keyboard.up("Escape");
    await expect(page.getByTestId(`workspace-detached-${name}`)).toHaveCount(0);
    await expect(canvas).toBeVisible();
    await expect(canvas).toHaveAttribute("data-e2e-original-canvas", "true");
    expect((await graph.boundingBox())!.width).toBeCloseTo(normalGraphWidth, 0);
  }
});

test("shows annotations directly after attributes in Details and keeps full metadata reachable", async ({
  page,
}) => {
  await mockAnnotations(page, (resource) =>
    resource.includes("P03023")
      ? {
          resource,
          identifier: "P03023",
          collection: { prefix: "uniprot", name: "UniProt Knowledgebase" },
          ontology: { label: "Lac repressor", description: "Repressor of the lactose operon." },
          uniprot: { organism: "Escherichia coli" },
        }
      : { resource, errors: [], warnings: [] },
  );
  await openDashboard(page);
  await tableRow(page, speciesPk("PX")).locator("td").first().click();
  const inspector = page.getByTestId("inspector");
  await expect(inspector.getByTestId("equation-block")).toHaveCount(0);
  await expect(inspector.getByTestId("inspector-toggle-annotations")).toHaveCount(0);
  await expect(inspector.getByRole("heading", { name: "Annotations", exact: true })).toHaveCount(0);
  const sections = inspector.locator('[data-testid^="inspector-section-"]');
  expect(
    await sections.evaluateAll((items) => items.map((item) => item.getAttribute("data-testid"))),
  ).toEqual(["inspector-section-attributes", "inspector-section-annotations"]);

  const card = inspector.getByTestId("annotation-card").filter({ hasText: "Lac repressor" });
  await expect(card.getByTestId("annotation-label")).toHaveText("Lac repressor");
  await expect(card.getByTestId("annotation-description")).toBeVisible();
  await card.getByTestId("annotation-metadata-toggle").click();
  await expect(card.getByTestId("annotation-uniprot")).toContainText("Escherichia coli");
  await expect(card.getByTestId("annotation-description")).toBeVisible();
  await expect(card.getByTestId("annotation-identifier")).toHaveAttribute(
    "href",
    "https://www.uniprot.org/uniprotkb/P03023",
  );
  expect(query(page, "pk")).toBe(speciesPk("PX"));
});

test("finds an annotation URI and a numeric attribute in the shared dashboard search", async ({
  page,
}) => {
  const canvas = await openDashboard(page);
  await rememberCanvas(canvas);
  for (const { text, pk, id } of [
    { text: "http://identifiers.org/uniprot/P03023", pk: speciesPk("PX"), id: "PX" },
    { text: "216.404", pk: `${EXAMPLE}/Parameter:alpha`, id: "alpha" },
  ]) {
    await search(page, text);
    await globalHit(page, "element", pk).click();
    await expect(page.getByTestId("inspector-id")).toHaveText(id);
    await expect(tableRow(page, pk)).toHaveAttribute("aria-selected", "true");
    expect(query(page, "q")).toBeNull();
    expect(query(page, "view")).toBeNull();
    await expect(canvas).toHaveAttribute("data-e2e-original-canvas", "true");
  }
});

test("searching across models opens the matching model and object", async ({ page }) => {
  const id = "model_definitions";
  const response = JSON.parse(
    readFileSync(new URL("../fixtures/model_definitions.json", import.meta.url), "utf8"),
  );
  await mockExample(page, id, response);

  await page.goto(`/examples/${id}`);
  await expect(page.getByTestId("model-select")).toHaveValue(id);
  await search(page, "A");
  const pk = "m1/Species:A";
  await globalHit(page, "element", pk).click();
  await expect(page.getByTestId("model-select")).toHaveValue("m1");
  await expect(page.getByTestId("inspector-id")).toHaveText("A");
  await expect(tableRow(page, pk)).toHaveAttribute("aria-selected", "true");
});

test("resizes the desktop panels and offers focused views on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const canvas = await openDashboard(page);
  await expectCompactHeader(page);
  await rememberCanvas(canvas);
  const table = page.getByTestId("workspace-tables");
  const width = (await table.boundingBox())!.width;
  const divider = page.locator('[data-workspace-resize="columnsWidth"]');
  await divider.press("ArrowLeft");
  await expect.poll(async () => (await table.boundingBox())!.width).toBeLessThan(width);
  await expect(canvas).toHaveAttribute("data-e2e-original-canvas", "true");
  await expectNoPageOverflow(page);
  await page.screenshot({ path: "test-results/dashboard-desktop-compact.png" });

  await page.setViewportSize({ width: 412, height: 915 });
  await expect(page.getByTestId("explorer-workspace")).toHaveCount(0);
  await waitForGraph(page);
  await expect(page.getByTestId("network-canvas")).toHaveCSS("background-color", "rgb(23, 33, 43)");
  await expectNoPageOverflow(page);
  await page.screenshot({ path: "test-results/dashboard-compact.png" });

  await page.getByTestId("view-tables").click();
  await expect(page.getByTestId("tables")).toBeVisible();
  await page.getByTestId("view-equations").click();
  await expect(page.getByTestId("equations-view")).toBeVisible();
  await expectNoPageOverflow(page);
});

test("keeps Details left and Equations full-height with independent column widths", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const canvas = await openDashboard(page);
  await tableRow(page, speciesPk("PX")).press("Enter");
  await expect(page.getByTestId("inspector-id")).toHaveText("PX");
  await rememberCanvas(canvas);
  const rects = async () =>
    Object.fromEntries(
      await Promise.all(
        ["network", "details", "simulation", "tables", "equations"].map(
          async (name) =>
            [name, (await page.getByTestId(`workspace-panel-${name}`).boundingBox())!] as const,
        ),
      ),
    );
  const initial = await rects();
  const tablesHeight = page.locator('[data-workspace-resize="tablesHeight"]');
  const tablesHandle = (await tablesHeight.boundingBox())!;
  await page.mouse.move(tablesHandle.x + tablesHandle.width / 2, tablesHandle.y + 2);
  await page.mouse.down();
  await page.mouse.move(tablesHandle.x + tablesHandle.width / 2, tablesHandle.y - 38, { steps: 4 });
  await page.mouse.up();
  let current = await rects();
  expect(current.tables!.height).toBeCloseTo(initial.tables!.height + 40, 0);
  expect(current.equations).toEqual(initial.equations);

  expect(initial.details!.x + initial.details!.width).toBeLessThanOrEqual(initial.network!.x);
  expect(initial.network!.x + initial.network!.width).toBeLessThanOrEqual(initial.equations!.x);
  expect(initial.details!.y).toBe(initial.equations!.y);
  expect(initial.details!.height + initial.simulation!.height + 4).toBeCloseTo(
    initial.equations!.height,
    0,
  );
  expect(initial.network!.height + initial.tables!.height + 4).toBeCloseTo(
    initial.equations!.height,
    0,
  );
  const detailsWidth = current.details!.width;
  const columnWidth = current.equations!.width;
  await page.locator('[data-workspace-resize="detailsWidth"]').press("ArrowRight");
  current = await rects();
  expect(current.details!.width).toBeCloseTo(detailsWidth + 16, 0);
  expect(current.equations!.width).toBeCloseTo(columnWidth, 0);
  const columns = page.locator('[data-workspace-resize="columnsWidth"]');
  await expect(columns).toHaveCount(1);
  await columns.press("ArrowLeft");
  current = await rects();
  expect(current.details!.width).toBeCloseTo(detailsWidth + 16, 0);
  expect(current.equations!.width).toBeCloseTo(columnWidth + 16, 0);
  expect(current.network!.width).toBeCloseTo(current.tables!.width, 0);
  expect(current.tables!.height).toBeCloseTo(initial.tables!.height + 40, 0);
  expect(current.equations!.height).toBe(initial.equations!.height);

  const cancelHandle = (await tablesHeight.boundingBox())!;
  await page.mouse.move(cancelHandle.x + cancelHandle.width / 2, cancelHandle.y + 2);
  await page.mouse.down();
  await page.mouse.move(cancelHandle.x + cancelHandle.width / 2, cancelHandle.y - 18);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(await rects()).toEqual(current);

  const bounds = Object.values(current);
  for (let i = 0; i < bounds.length; i++) {
    for (const other of bounds.slice(i + 1)) {
      const a = bounds[i]!;
      const overlapX = Math.min(a.x + a.width, other.x + other.width) - Math.max(a.x, other.x);
      const overlapY = Math.min(a.y + a.height, other.y + other.height) - Math.max(a.y, other.y);
      expect(overlapX <= 0 || overlapY <= 0).toBe(true);
    }
  }
  await expect(canvas).toHaveAttribute("data-e2e-original-canvas", "true");
  await expect.poll(() => query(page, "pk")).toBe(speciesPk("PX"));
  await expectNoPageOverflow(page);
  await page.screenshot({ path: "test-results/dashboard-independent-splits.png" });
  await page.reload();
  await waitForGraph(page);
  const restored = await rects();
  expect(restored).toEqual(current);
});

test("reveals a selected row below the sticky header in a short table", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openDashboard(page);
  const divider = page.locator('[data-workspace-resize="tablesHeight"]');
  for (let i = 0; i < 8; i++) await divider.press("ArrowDown");

  const table = page.getByTestId("table-Species");
  const header = table.locator("thead");
  const pk = speciesPk("PX");
  const row = tableRow(page, pk);
  const rowOffset = async () => {
    const heading = (await header.boundingBox())!;
    return (await row.boundingBox())!.y - heading.y - heading.height;
  };
  // Set up a hidden row independently of hover hit testing over a resized pane.
  await table.evaluate((element) => {
    element.scrollTop = 300;
  });
  await expect.poll(rowOffset).toBeLessThan(0);

  await toggleNetworkObjects(page);
  await networkObject(page, pk).click();
  await expect(row).toHaveAttribute("aria-selected", "true");
  await expect.poll(rowOffset).toBeGreaterThanOrEqual(-0.5);
});

test("opens linked model and document details on dashboard reload", async ({ page }) => {
  const entry = Object.values(report.reports)[0]!.report;
  const targets = [
    { pk: entry.models[0]!.pk, label: "Model" },
    { pk: entry.document.pk, label: "SBMLDocument" },
  ];
  const inspector = page.getByTestId("inspector-type");
  for (const { pk, label } of targets) {
    await page.goto(`${PATH}?pk=${encodeURIComponent(pk)}`);
    await expect(inspector).toHaveText(label);
    await page.reload();
    await expect(inspector).toBeVisible();
    await expect(inspector).toHaveText(label);
    await expect(page.getByTestId("explorer-workspace")).toBeVisible();
  }
});

test("the overview follows the active entry and model while selection stays clear", async ({
  page,
}) => {
  for (const [id, fixture] of [
    ["CompModels", "comp_models"],
    ["model_definitions", "model_definitions"],
  ]) {
    const response = JSON.parse(
      readFileSync(new URL(`../fixtures/${fixture}.json`, import.meta.url), "utf8"),
    ) as FixtureResponse;
    await mockExample(page, id, response);
  }

  const overview = page.getByTestId("report-overview");
  const modelLink = overview.getByTestId("overview-model-link");
  const comp = "./models/omex_comp.xml";
  await page.goto(`/examples/CompModels?entry=${encodeURIComponent(comp)}`);
  await expect(modelLink).toHaveText("omex_comp");
  await expect(overview.getByTestId("overview-entry")).toHaveText(comp);
  expect(query(page, "pk")).toBeNull();

  const minimal = "./models/omex_minimal.xml";
  await page.getByTestId("entry-select").selectOption(minimal);
  await expect(modelLink).toHaveText("omex_minimal");
  await expect(overview.getByTestId("overview-entry")).toHaveText(minimal);
  await expect(overview.getByTestId("overview-validation")).toHaveText("No validation issues");
  expect(query(page, "pk")).toBeNull();

  await page.goto("/examples/model_definitions");
  await expect(modelLink).toHaveText("model_definitions");
  await page.getByTestId("model-select").selectOption("m1");
  await expect(modelLink).toHaveText("m1");
  expect(query(page, "pk")).toBeNull();

  await modelLink.click();
  await expect(page.getByTestId("inspector-id")).toHaveText("m1");
  expect(query(page, "pk")).toBe("m1/Model:m1");
  const collapseDetails = page.getByTestId("workspace-collapse-details");
  await collapseDetails.click();
  await expect(collapseDetails).toHaveAttribute("aria-expanded", "false");
  await page.getByTestId("workspace-clear").click();
  await expect(modelLink).toHaveText("m1");
  await expect(collapseDetails).toHaveAttribute("aria-expanded", "true");
  expect(query(page, "pk")).toBeNull();
  await page.getByTestId("inspector-toggle-overview-document").click();
  await expect(overview.getByTestId("overview-document")).toBeHidden();
  await expect(page.getByTestId("overview-section-select")).toHaveCount(0);
  await page.getByTestId("inspector-toggle-overview-document").click();
  await expect(overview.getByTestId("overview-document")).toBeVisible();
  await overview.getByTestId("overview-document-link").click();
  await expect(page.getByTestId("inspector-type")).toHaveText("SBMLDocument");
});

test("shows the objectives and declared bounds next to the network of an FBC model", async ({
  page,
}) => {
  const id = "fbc_constraints_v3";
  const response = JSON.parse(
    readFileSync(new URL("../fixtures/fbc_constraints_v3.json", import.meta.url), "utf8"),
  );
  await mockExample(page, id, response);

  await page.goto(`/examples/${id}`);
  await waitForGraph(page);
  await expect(page.getByTestId("workspace-tables")).toBeVisible();
  const math = page.getByTestId("constraint-based-math");
  await expect(math.getByTestId("math-objectives")).toBeVisible();
  await expect(math.getByTestId("math-user-defined-constraints")).toBeVisible();
  await expect(page.getByTestId("equations-view")).toHaveCount(0);
  await page.screenshot({ path: "test-results/dashboard-fbc.png" });
});

test("selects an offscreen result in a large graph and reveals its virtual row and equation", async ({
  page,
}) => {
  const steps = 1_000;
  const response = connectedReport(steps);
  await mockExample(page, EXAMPLE, response, validation);

  const canvas = await openDashboard(page);
  await rememberCanvas(canvas);
  const id = chainSpecies(steps - 1);
  const pk = speciesPk(id);
  const visibleRows = page.getByTestId("workspace-tables").locator("tbody tr[data-pk]");
  const equations = page.getByTestId("equations-view");
  const visibleOdes = equations.getByTestId("equations-odeSystem").getByTestId("equation-row");
  const visibleRates = equations.getByTestId("equations-reactionRates").getByTestId("equation-row");
  await expect(page.getByTestId("network-counts")).toHaveText(
    `${steps * 2 + 18} objects · ${steps * 2 + 18} links`,
  );
  expect(await visibleRows.count()).toBeLessThan(100);
  expect(await visibleOdes.count()).toBeLessThan(100);
  expect(await visibleRates.count()).toBeLessThan(100);
  await expect(tableRow(page, pk)).toHaveCount(0);
  await expect(equationSymbol(page, pk)).toHaveCount(0);

  await search(page, id);
  await globalHit(page, "element", pk).click();
  await expect.poll(() => query(page, "q")).toBeNull();
  await expect(page.getByTestId("inspector-id")).toHaveText(id);
  await expect(tableRow(page, pk)).toHaveAttribute("aria-selected", "true");
  await expect(tableRow(page, pk)).toBeInViewport();
  await expect(equationSymbol(page, pk)).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(equationSymbol(page, pk)).toBeInViewport();
  await expect(canvas).toHaveAttribute("data-e2e-original-canvas", "true");

  const previousPk = speciesPk(chainSpecies(steps - 2));
  const row = (await tableRow(page, pk).boundingBox())!;
  const previousRow = (await tableRow(page, previousPk).boundingBox())!;
  expect(Math.round(row.y - previousRow.y)).toBe(28);
  await tableRow(page, previousPk).press("Enter");
  await expect.poll(() => query(page, "pk")).toBe(previousPk);
  await expect(equationSymbol(page, previousPk)).toBeInViewport();
  await expect(canvas).toHaveAttribute("data-e2e-original-canvas", "true");

  const ratePk = chainReactionPk(steps - 2);
  await equations
    .locator(
      `[data-equation-of=${JSON.stringify(previousPk)}] .katex [data-pk=${JSON.stringify(ratePk)}]`,
    )
    .click();
  await expect(tableRow(page, ratePk)).toHaveAttribute("aria-selected", "true");
  await expect(tableRow(page, ratePk)).toBeInViewport();
  await expect(equationSymbol(page, ratePk)).toBeInViewport();
  await expect(canvas).toHaveAttribute("data-e2e-original-canvas", "true");

  await page.getByTestId("workspace-collapse-equations").click();
  await expect(equations).toBeHidden();
  await search(page, "terminalFlux");
  const terminal = globalHit(page, "equation", pk);
  await expect(terminal).toBeVisible();
  await expect(
    page.getByTestId("global-search-results").getByTestId("global-search-result"),
  ).toHaveCount(1);
  await terminal.click();
  await expect(page.getByTestId("inspector-id")).toHaveText(id);
  await expect(equationSymbol(page, pk)).toBeInViewport();
  await expect(canvas).toHaveAttribute("data-e2e-original-canvas", "true");
  expect(await visibleRows.count()).toBeLessThan(100);
  expect(await visibleOdes.count()).toBeLessThan(100);
  expect(await visibleRates.count()).toBeLessThan(100);
});

test("scrolls continuously through large equation sections and refreshes after collapsing a section", async ({
  page,
}) => {
  const response = connectedReport(1_000);
  const system = Object.values(response.reports)[0]!.report.odeSystem;
  Object.assign(system, {
    functions: Array.from({ length: 1_000 }, (_, index) => ({
      variable: null,
      lhs: `f_{${index}}(x)`,
      lines: index % 20 === 0 ? ["x", "+ 1", "+ 2"] : ["x"],
      origin: "function",
    })),
    initial: [{ variable: null, lhs: "z_0", lines: ["42"], origin: "initial_assignment" }],
    events: [
      { event: null, trigger: "t > 10", assignments: [], persistent: true, initialValue: false },
    ],
  });
  await mockExample(page, EXAMPLE, response, validation);
  await openDashboard(page);
  const opened = page.waitForEvent("popup");
  await page.getByTestId("workspace-popout-equations").click();
  const popup = await opened;
  await expect(popup.getByTestId("workspace-panel-equations")).toBeVisible();
  await popup.getByTestId("workspace-zoom-equations").click();
  for (let i = 0; i < 5; i++)
    await popup.getByRole("button", { name: "Zoom out Equations", exact: true }).click();
  await popup.keyboard.press("Escape");
  const equations = popup.getByTestId("equations-view");
  const odes = equations.getByTestId("equations-odeSystem");
  const rates = equations.getByTestId("equations-reactionRates");
  await expect(equations.getByTestId("equation-pagination")).toHaveCount(0);
  const toggles = equations.getByTestId("equation-group-toggle");
  await expect(toggles).toHaveCount(6);
  for (const toggle of await toggles.all())
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(await odes.getByTestId("equation-row").count()).toBeLessThan(160);

  await equations.evaluate((element) => {
    element.scrollTop = element.clientHeight * 3;
  });
  await expect(odes.locator('[data-equation-location="odes:0"]')).toHaveCount(0);
  await expect.poll(() => odes.getByTestId("equation-row").count()).toBeGreaterThan(10);
  expect(await odes.getByTestId("equation-row").count()).toBeLessThan(160);

  await popup.getByTestId("equations-group").selectOption("functions");
  await expect(equations.locator('[data-equation-location="functions:0"]')).toBeInViewport();
  await popup.getByTestId("equations-group").selectOption("events");
  await expect(equations.getByTestId("equations-odeEvents")).toBeInViewport();
  await expect(equations.locator('[data-equation-location="functions:999"]')).toBeAttached();
  expect(await equations.getByTestId("equation-row").count()).toBeLessThan(160);
  await popup.getByTestId("equations-group").selectOption("initial");
  await expect(equations.getByTestId("equations-odeInitial")).toBeInViewport();

  // A reader's wheel, scrollbar press or key cancels the brief section-jump tracking.
  await equations.dispatchEvent("wheel");
  await equations.evaluate((element) => {
    element.scrollTop = 0;
  });
  await odes.getByTestId("equation-group-toggle").click();
  await equations.getByTestId("equations-odeInitial").getByTestId("equation-group-toggle").click();
  await expect(rates.locator('[data-equation-location="reactions:0"]')).toBeInViewport();
  await expect.poll(() => rates.getByTestId("equation-row").count()).toBeGreaterThan(10);
  expect(await rates.getByTestId("equation-row").count()).toBeLessThan(160);
  await expectNoPageOverflow(popup);
  await popup.close();
});

test("filters a large model beyond the suggestion limit and reveals a late original equation", async ({
  page,
}) => {
  const response = connectedReport(1_000);
  await mockExample(page, EXAMPLE, response, validation);
  const canvas = await openDashboard(page);
  await rememberCanvas(canvas);
  await page.getByTestId("search-input").fill("stressS");
  await page.getByTestId("search-filter-toggle").click();
  await expect(page.getByTestId("search-filter-toggle")).toHaveAttribute("aria-busy", "false");
  await expect(page.getByTestId("section-count")).toHaveText("1001 / 1006 rows");
  await page.getByTestId("search-input").click();
  await expect(page.getByTestId("global-search-result").first()).toBeVisible();
  expect(await page.getByTestId("global-search-result").count()).toBeLessThanOrEqual(60);
  await page.getByTestId("search-input").press("Escape");
  const table = page.getByTestId("table-Species");
  await table.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  const pk = speciesPk(chainSpecies(999));
  await expect(tableRow(page, pk)).toBeInViewport();
  await tableRow(page, pk).press("Enter");
  const equation = page
    .getByTestId("equations-view")
    .locator('[data-equation-location="odes:1005"]');
  await expect(equation).toBeInViewport();
  await expect(equation).toHaveAttribute("data-equation-of", pk);
  await expect(equation).toHaveClass(/bg-selected/);
  await expect.poll(() => query(page, "q")).toBe("stressS");
  await expect(canvas).toHaveAttribute("data-e2e-original-canvas", "true");
});
