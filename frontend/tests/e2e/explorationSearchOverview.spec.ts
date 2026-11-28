import { expect, test } from "@playwright/test";

import { expectReport, query, search } from "./helpers";

test.use({
  launchOptions: {
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});

const EXAMPLE = "BIOMD0000000012";
const PATH = `/examples/${EXAMPLE}`;
const PX = `${EXAMPLE}/Species:PX`;

test("scoped search reports reasons and filters the three linked views while selecting", async ({
  page,
}) => {
  await page.goto(PATH);
  await expectReport(page);
  const input = page.getByTestId("search-input");
  await expect(input).toBeFocused();
  expect(await input.getAttribute("placeholder")).toBeNull();
  const filter = page.getByTestId("search-filter-toggle");
  await filter.click();
  await expect(filter).toHaveText("Filter on");
  await expect(filter).toHaveAttribute("aria-pressed", "true");
  const scoped = `type:species compartment:cell model:${EXAMPLE} PX`;
  await search(page, scoped);

  const scopes = page.getByTestId("search-scopes");
  await expect(scopes.locator("li")).toHaveText([
    "Type species",
    "Compartment cell",
    `Model ${EXAMPLE}`,
  ]);
  const hit = page
    .getByTestId("global-search-result")
    .and(page.locator(`[data-kind=element][data-pk=${JSON.stringify(PX)}]`));
  await expect(hit.getByTestId("global-search-reason")).toHaveText("ID");
  const table = page.getByTestId("table-Species");
  await expect(table.locator("tbody tr[data-pk]")).toHaveCount(1);
  await expect(page.getByTestId("network-counts")).toContainText(/^1 \/ /);
  await expect(page.getByTestId("equations-odeSystem").getByTestId("equation-row")).toHaveCount(1);

  await hit.click();
  await expect(page.getByTestId("inspector-id")).toHaveText("PX");
  expect(query(page, "q")).toBe(scoped);
  expect(query(page, "filter")).toBe("1");
  await page.getByTestId("search-clear").click();
  await expect(scopes).toHaveCount(0);
  await expect(table.locator("tbody tr[data-pk]")).toHaveCount(6);
  await filter.click();
  await expect(filter).toHaveAttribute("aria-pressed", "false");
});

test("unselected details summarize scientific model structure", async ({ page }) => {
  await page.goto(PATH);
  await expectReport(page);
  const overview = page.getByTestId("report-overview");
  await expect(overview.getByTestId("overview-model-kind")).toHaveText("Kinetic model");
  await expect(overview.getByTestId("overview-quantities")).toContainText("ODE states 6");
  await expect(overview.getByTestId("overview-quantities")).toContainText(
    "Assignment-controlled 9",
  );
  await expect(overview.getByTestId("overview-quantities")).toContainText("Fixed 8");
  await expect(overview.getByTestId("overview-controls")).toContainText("9 rules");
  await expect(overview.getByTestId("overview-missing-kinetics")).toHaveCount(0);
  await expect(overview.getByTestId("overview-document")).toBeVisible();
  expect(query(page, "pk")).toBeNull();
});
