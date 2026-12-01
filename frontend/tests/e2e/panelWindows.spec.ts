import { expect, test } from "./test";

test("keeps detached simulation controls synchronized and restores the same plot on window close", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/examples/BIOMD0000000012");
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 1", { timeout: 60_000 });
  const canvas = page.getByTestId("simulation-plot").locator("canvas");
  await canvas.evaluate((element) => element.setAttribute("data-original-plot", "true"));
  const opened = page.waitForEvent("popup");
  await page.getByTestId("workspace-popout-simulation").click();
  const popup = await opened;
  popup.on("pageerror", (error) => errors.push(error.message));
  await expect(popup.getByTestId("simulation-plot").locator("canvas")).toHaveAttribute(
    "data-original-plot",
    "true",
  );
  await popup.getByTestId("simulation-deselect-all").click();
  for (const checkbox of await page.getByTestId("simulation-table-plot").all())
    await expect(checkbox).not.toBeChecked();
  await popup.getByTestId("simulation-select-all").click();
  for (const checkbox of await page.getByTestId("simulation-table-plot").all())
    await expect(checkbox).toBeChecked();
  const input = page
    .locator('tr[data-pk="BIOMD0000000012/Species:Y"]')
    .getByTestId("simulation-input");
  await input.fill("25");
  await input.press("Tab");
  await expect(popup.getByTestId("simulation-run-count")).toHaveText("Run 2", { timeout: 60_000 });
  await popup.getByTestId("simulation-reset-inputs").click();
  await expect(input).toHaveValue("20");
  await expect(popup.getByTestId("simulation-run-count")).toHaveText("Run 3", { timeout: 60_000 });
  await popup.getByTestId("simulation-end").fill("5");
  await popup.getByTestId("simulation-end").press("Enter");
  await expect(popup.getByTestId("simulation-run-count")).toHaveText("Run 4", { timeout: 60_000 });
  await page.getByRole("button", { name: "Switch to light theme" }).click();
  await expect(popup.locator("html")).toHaveAttribute("data-theme", "light");
  await popup.close();
  await expect(page.getByTestId("workspace-detached-simulation")).toHaveCount(0);
  await expect(canvas).toHaveAttribute("data-original-plot", "true");
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 4");
  expect(errors).toEqual([]);
});

test("scrolls a large detached table and shares its selected object with Details", async ({
  page,
}) => {
  const { readFileSync } = await import("node:fs");
  const { mockExample } = await import("./browserFixtures");
  const response = JSON.parse(
    readFileSync(new URL("../fixtures/repressilator.json", import.meta.url), "utf8"),
  );
  const entry = Object.values(response.reports)[0] as {
    report: {
      models: { pk: string; listOfSpecies: Record<string, unknown>[] }[];
      linkGraph: { nodes: Record<string, unknown> };
    };
  };
  const model = entry.report.models[0]!;
  for (let i = 0; i < 1500; i++) {
    const id = `extra${i}`;
    const pk = `BIOMD0000000012/Species:${id}`;
    model.listOfSpecies.push({ ...model.listOfSpecies[0]!, pk, id, name: id });
    entry.report.linkGraph.nodes[pk] = { pk, id, sbmlType: "Species", model: model.pk };
  }
  await mockExample(page, "BIOMD0000000012", response);
  await page.goto("/examples/BIOMD0000000012");
  await expect(page.getByTestId("table-Species")).toBeVisible();
  const opened = page.waitForEvent("popup");
  await page.getByTestId("workspace-popout-tables").click();
  const popup = await opened;
  const table = popup.getByTestId("table-Species");
  await expect(table).toBeVisible();
  await popup.getByTestId("workspace-zoom-tables").click();
  for (let i = 0; i < 5; i++)
    await popup.getByRole("button", { name: "Zoom out Tables", exact: true }).click();
  await popup.keyboard.press("Escape");
  await table.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  const row = table.locator('tr[data-pk="BIOMD0000000012/Species:extra1499"]');
  await expect(row).toBeVisible();
  expect(await table.locator("tbody tr[data-pk]").count()).toBeLessThan(80);
  await popup.getByTestId("workspace-zoom-tables").click();
  for (let i = 0; i < 15; i++)
    await popup.getByRole("button", { name: "Zoom in Tables", exact: true }).click();
  await popup.keyboard.press("Escape");
  await table.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(row).toBeVisible();
  await row.click();
  await expect(page.getByTestId("inspector-id")).toHaveText("extra1499");
  await popup.close();
  await expect(page.getByTestId("workspace-detached-tables")).toHaveCount(0);
  await expect(page.getByTestId("inspector-id")).toHaveText("extra1499");
});
