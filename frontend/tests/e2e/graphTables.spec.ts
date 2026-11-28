import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import { query } from "./helpers";

const example = "BIOMD0000000012";
const path = `/examples/${example}`;
const px = `${example}/Species:PX`;
const reaction = `${example}/Reaction:Reaction1`;
const report = JSON.parse(
  readFileSync(new URL("../fixtures/repressilator.json", import.meta.url), "utf8"),
);
const validation = JSON.parse(
  readFileSync(new URL("../fixtures/validation-repressilator.json", import.meta.url), "utf8"),
);

test.use({
  launchOptions: {
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});

test("graph data tables link visual rows to Details, equations and canonical SBML tables", async ({
  page,
}) => {
  await page.route(`**/api${path}`, (route) => route.fulfill({ json: report }));
  await page.route(`**/api/validation${path}`, (route) => route.fulfill({ json: validation }));
  await page.route(/\/api\/annotation_resource\?/, (route) =>
    route.fulfill({ json: { resource: route.request().url(), errors: [], warnings: [] } }),
  );
  await page.goto(path);
  const selector = page.getByTestId("workspace-table-type");
  await selector.selectOption("nodes");
  const nodes = page.getByTestId("graph-table-nodes");
  const node = nodes.locator(`tr[data-pk=${JSON.stringify(px)}]`);
  await expect(node).toBeVisible({ timeout: 30_000 });
  await node.press("Enter");
  await expect.poll(() => query(page, "pk")).toBe(px);
  await expect(node).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("inspector-id")).toHaveText("PX");
  const equation = page
    .getByTestId("equations-view")
    .locator(`[data-equation-of=${JSON.stringify(px)}] .katex [data-pk=${JSON.stringify(px)}]`)
    .first();
  await expect(equation).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

  await page.getByTestId("graph-table-columns").click();
  await page.getByLabel("uniprot IDs", { exact: true }).check();
  await page.keyboard.press("Escape");
  await expect(node).toContainText("P03023");
  const selectedOnly = page.getByTestId("graph-table-selected-only");
  await selectedOnly.click();
  await expect(nodes.getByTestId("graph-table-row")).toHaveCount(1);
  await page.getByTestId("workspace-clear").click();
  await expect(page.getByTestId("graph-table-empty")).toHaveText("No selected rows.");
  await expect(page.getByTestId("report-overview")).toBeVisible();

  await selector.selectOption("edges");
  const edges = page.getByTestId("graph-table-edges");
  const edge = edges
    .getByTestId("graph-table-row")
    .filter({ hasText: /Reaction1reactant/ })
    .first();
  await expect(edge).toBeVisible();
  const reference = await edge.getAttribute("data-pk");
  expect(reference).toContain("/SpeciesReference:");
  await edge.click();
  await expect.poll(() => query(page, "pk")).toBe(reference);
  await expect(edge).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("inspector")).toBeVisible();
  await expect(selector).toHaveValue("edges");

  await selector.selectOption("Reaction");
  await expect(edges).toHaveCount(0);
  await expect(
    page.getByTestId("table-Reaction").locator(`tr[data-pk=${JSON.stringify(reaction)}]`),
  ).toHaveAttribute("aria-selected", "true");
});
