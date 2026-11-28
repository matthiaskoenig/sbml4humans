import { expect, test } from "@playwright/test";

test("maps node and edge table values without losing selection, positions or the default style", async ({
  page,
}) => {
  await page.goto("/examples/BIOMD0000000012?pk=BIOMD0000000012%2FSpecies%3APX");
  await expect(page.getByTestId("inspector-id")).toHaveText("PX");
  await expect(page.getByTestId("network-status")).toHaveCount(0);
  const canvas = await page.getByTestId("network-canvas").locator("canvas").first().elementHandle();
  await page.getByTestId("network-mappings-toggle").click();
  const panel = page.getByTestId("network-mappings-panel");
  await expect(panel).toBeVisible();
  await page.getByTestId("mapping-nodeColor").selectOption("type");
  await expect(
    panel.getByTestId("network-mapping-legend").filter({ hasText: "Node color" }),
  ).toContainText("Species");
  await page.getByTestId("mapping-nodeSize").selectOption("initialAmount");
  await expect(
    panel.getByTestId("network-mapping-legend").filter({ hasText: "Node size" }),
  ).toContainText("12–42 px");
  await page.getByTestId("mapping-edgeColor").selectOption("role");
  await page.getByTestId("mapping-edgeWidth").selectOption("stoichiometry");
  await expect(panel.getByTestId("network-mapping-legend")).toHaveCount(4);
  await expect(page.getByTestId("network-mappings-toggle")).toHaveAccessibleName(
    "Visual mappings (4 active)",
  );
  await expect(page.getByTestId("inspector-id")).toHaveText("PX");
  await expect(page.getByTestId("network-counts")).toHaveText("18 objects · 18 links");
  await expect(page.getByTestId("network-status")).toHaveCount(0);
  expect(await canvas!.evaluate((element) => element.isConnected)).toBe(true);
  await page.getByTestId("network-mappings-reset").click();
  await expect(panel.getByTestId("network-mapping-legend")).toHaveCount(0);
  await expect(page.getByTestId("mapping-nodeColor")).toHaveValue("");
  await expect(page.getByTestId("network-mappings-toggle")).toHaveAccessibleName("Visual mappings");
});
