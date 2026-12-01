import { expect, test, type Page } from "./test";

import { query } from "./helpers";

test.use({
  launchOptions: {
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});

const PATH = "/examples/BIOMD0000000012";
const PX = "BIOMD0000000012/Species:PX";
const R7 = "BIOMD0000000012/Reaction:Reaction7";

async function filter(page: Page, text: string): Promise<void> {
  await page.getByTestId("search-input").fill(text);
  const toggle = page.getByTestId("search-filter-toggle");
  if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
  else await page.getByTestId("search-input").press("Enter");
  await expect.poll(() => query(page, "q")).toBe(text);
  await expect(toggle).toHaveAttribute("aria-busy", "false");
}

test("filters all panels, preserves exploration and restores everything when cleared", async ({
  page,
}) => {
  await page.goto(PATH);
  const canvas = page.getByTestId("network-canvas").locator("canvas");
  // Cold renderer downloads and software WebGL initialization need the graph startup budget.
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("network-status")).toHaveCount(0, { timeout: 30_000 });
  await canvas.evaluate((element) => element.setAttribute("data-original", "yes"));
  await filter(page, "LacI protein");
  await expect.poll(() => query(page, "filter")).toBe("1");
  const table = page.getByTestId("workspace-tables");
  await expect(table.locator("tbody tr[data-pk]")).toHaveCount(1);
  await expect(table.locator(`tr[data-pk="${PX}"]`)).toBeVisible();
  await expect(page.getByTestId("section-count")).toHaveText("1 / 6 rows");
  const equations = page.getByTestId("equations-view");
  await expect(
    equations.getByTestId("equations-odeSystem").getByTestId("equations-count"),
  ).toHaveText("1 / 6");
  await expect(equations.locator('[data-equation-of$="Species:PY"]')).toHaveCount(0);
  await expect(page.getByTestId("network-counts")).toHaveText(/\d+ \/ 18 objects/);

  await table.locator(`tr[data-pk="${PX}"] td`).first().click();
  await expect(page.getByTestId("inspector-id")).toHaveText("PX");
  await expect.poll(() => query(page, "q")).toBe("LacI protein");
  await equations.locator(`[data-equation-of="${PX}"] .katex-html [data-pk="${R7}"]`).click();
  await expect(page.getByTestId("inspector-id")).toHaveText("Reaction7");
  await expect(table.locator(`tr[data-pk="${R7}"]`)).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => query(page, "q")).toBe("LacI protein");
  await expect(canvas).toHaveAttribute("data-original", "yes");

  await page.getByTestId("search-clear").click();
  await expect.poll(() => query(page, "q")).toBeNull();
  await expect(
    equations.getByTestId("equations-odeSystem").getByTestId("equation-row"),
  ).toHaveCount(6);
  await expect(page.getByTestId("network-counts")).toHaveText("18 objects · 18 links");
  await page.getByTestId("workspace-table-type").selectOption("Species");
  await expect(table.locator("tbody tr[data-pk]")).toHaveCount(6);
  await expect(canvas).toHaveAttribute("data-original", "yes");
});

test("reveals Details again when the same filtered result is activated", async ({ page }) => {
  await page.goto(`${PATH}?filter=1&q=LacI%20protein`);
  const input = page.getByTestId("search-input");
  const hit = page.locator(
    `[data-testid="global-search-result"][data-kind="element"][data-pk="${PX}"]`,
  );
  const details = page.getByTestId("workspace-collapse-details");
  await input.click();
  await hit.click();
  await expect(page.getByTestId("inspector-id")).toHaveText("PX");
  await details.click();
  await expect(details).toHaveAttribute("aria-expanded", "false");

  const selectedUrl = page.url();
  await input.click();
  await hit.click();
  await expect(details).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("inspector-id")).toHaveText("PX");
  await expect(input).toBeFocused();
  await expect(page).toHaveURL(selectedUrl);
});

test("filters numeric content, handles no matches and keeps the mode in a reloadable URL", async ({
  page,
}) => {
  await page.goto(`${PATH}?filter=1`);
  await expect(page.getByTestId("workspace-tables")).toBeVisible();
  await filter(page, "216.404");
  await expect(page.getByTestId("workspace-table-type")).toHaveValue("Parameter");
  await expect(
    page.getByTestId("workspace-tables").locator('tr[data-pk$="Parameter:alpha"]'),
  ).toBeVisible();
  await expect(
    page.getByTestId("equations-view").getByTestId("equation-row").first(),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("search-filter-toggle")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("workspace-table-type")).toHaveValue("Parameter");
  await filter(page, "no-model-content-matches-this-string");
  await expect(page.getByTestId("workspace-tables").getByTestId("no-matches")).toBeVisible();
  await expect(page.getByTestId("equations-no-filter-results")).toBeVisible();
  await expect(page.getByTestId("network-counts")).toHaveText("0 / 18 objects · 18 links");
  await page.getByTestId("search-filter-toggle").click();
  await expect(page.getByTestId("network-counts")).toHaveText("18 objects · 18 links");
  await expect(page.getByTestId("equations-view").getByTestId("equation-row")).toHaveCount(33);
});

test("updates an active filter when annotation text finishes resolving", async ({ page }) => {
  let release!: () => void;
  const available = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("https://rest.uniprot.org/uniprotkb/*.json", async (route) => {
    if (!route.request().url().includes("P03023")) return route.fulfill({ json: {} });
    await available;
    return route.fulfill({
      json: {
        proteinDescription: {
          recommendedName: { fullName: { value: "Delayed ontology filter match" } },
        },
      },
    });
  });
  await page.goto(`${PATH}?pk=${encodeURIComponent(PX)}&filter=1`);
  await expect(page.getByTestId("inspector-id")).toHaveText("PX");
  await filter(page, "Delayed ontology filter match");
  await expect(page.getByTestId("workspace-tables").getByTestId("no-matches")).toBeVisible();
  release();
  await expect(page.getByTestId("workspace-tables").locator(`tr[data-pk="${PX}"]`)).toBeVisible();
  await expect(
    page.getByTestId("equations-odeSystem").locator(`[data-equation-of="${PX}"]`),
  ).toBeVisible();
  await expect(page.getByTestId("search-input")).toHaveValue("Delayed ontology filter match");
});

test("finds the displayed comp prefix in unlinked child equations", async ({ page }) => {
  await page.goto(
    `/examples/icg_model?entry=${encodeURIComponent("./models/icg_body.xml")}&filter=1&q=${encodeURIComponent("LI:icg")}`,
  );
  const equations = page.getByTestId("equations-view");
  await expect(equations).toBeVisible();
  await expect(page.getByTestId("search-filter-toggle")).toHaveAttribute("aria-busy", "false");
  await expect(equations.getByTestId("equation-row").first()).toBeVisible();
  await expect(
    equations.getByTestId("equation-lhs").filter({ hasText: "LI:icg" }).first(),
  ).toBeVisible();
  await expect(equations.locator('[data-pk*="LI__"]')).toHaveCount(0);
});
