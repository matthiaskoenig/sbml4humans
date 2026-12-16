import { readFileSync } from "node:fs";

import { expect, test } from "./test";

import { expectReport } from "./helpers";

test("the examples page lists the examples and opens one", async ({ page }) => {
  await page.goto("/examples");
  const cards = page.getByTestId("example-card");
  await expect(cards.first()).toBeVisible();
  expect(await cards.count()).toBeGreaterThan(50);
  await page.getByTestId("examples-filter").fill("repressilator");
  await expect(cards).toHaveCount(1);
  await expect(cards.first().getByTestId("example-id")).toHaveText("BIOMD0000000012");
  await cards.first().click();
  await expect(page).toHaveURL(/\/examples\/BIOMD0000000012/);
  await expectReport(page);
});

test("finds Jana Wolf's bundled model and simulates it without BioModels access", async ({
  page,
}) => {
  await page.route("https://www.biomodels.org/**", (route) => route.abort());
  await page.goto("/examples");
  await page.getByTestId("examples-filter").fill("Jana Wolf");
  const cards = page.getByTestId("example-card");
  await expect(cards).toHaveCount(1);
  await expect(cards.getByTestId("example-id")).toHaveText("BIOMD0000000206");
  await page.getByTestId("examples-filter").fill("Wolf2000");
  await expect(cards).toHaveCount(1);
  await cards.click();
  await expectReport(page);
  await expect(page).toHaveURL(/\/examples\/BIOMD0000000206/);
  await expect(page.getByTestId("simulation-plot")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("simulation-error")).toHaveCount(0);
});

test("an unknown example shows a catalog error", async ({ page }) => {
  await page.goto("/examples/nope");
  await expect(page.getByTestId("error-message")).toHaveText(
    "This example is not in the static catalog.",
  );
  await expect(page.getByTestId("error-traceback-toggle")).toHaveCount(0);
});

test("every card of the examples page shows the whole id of its example", async ({ page }) => {
  // the id of a written example names its file behind it and was cut off at 1440 px
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/examples");
  await expect(page.getByTestId("example-card").first()).toBeVisible();
  const clipped = await page
    .getByTestId("examples-grid")
    .evaluate((grid) =>
      [...grid.querySelectorAll('[data-testid="example-id"]')]
        .filter((id) => id.scrollWidth > id.clientWidth)
        .map((id) => id.textContent),
    );
  expect(clipped).toEqual([]);
});

const repositories = [
  {
    id: "pbpk-test",
    repository: "https://github.com/example/pbpk-test",
    category: "pbpk",
    title: "A whole-body model",
    summary: "Model of circulating drug concentrations after dosing.",
    website: "https://example.org/pbpk-test/",
    packages: [],
    release: null,
  },
  {
    id: "tissue-test",
    repository: "https://github.com/example/tissue-test",
    category: "tissue",
    title: "Liver glucose dynamics",
    summary: "Exchange of glucose between the liver and circulation.",
    website: null,
    packages: ["fbc"],
    release: null,
  },
  {
    id: "tissue-unknown",
    repository: "https://github.com/example/tissue-unknown",
    category: "tissue",
    title: "Tissue model with unindexed packages",
    summary: null,
    website: null,
    packages: null,
    release: null,
  },
];

function release(id: string, names: string[], { stale = false, tag = "v2.1.0" } = {}) {
  const repository = `https://github.com/example/${id}`;
  return {
    releaseTag: tag,
    releaseUrl: `${repository}/releases/tag/${tag}`,
    publishedAt: null,
    assets: names.map((name) => ({
      name,
      url: `${repository}/releases/download/${tag}/${name}`,
      size: 500,
    })),
    stale,
  };
}

test("bundled examples remain available while the repository catalog loads and filters combine", async ({
  page,
}) => {
  let publishCatalog!: () => void;
  const catalogReady = new Promise<void>((resolve) => (publishCatalog = resolve));
  await page.route("**/data/repositories.json", async (route) => {
    await catalogReady;
    await route.fulfill({ json: repositories });
  });
  await page.goto("/examples");
  await expect(page.getByTestId("examples-section-biomodels")).toBeVisible();
  await expect(page.getByTestId("examples-section-sbml")).toBeVisible();
  const tissue = page.getByTestId("examples-section-tissue");
  await expect(
    tissue.getByTestId("example-card").filter({ hasText: "Hepatic glucose metabolism" }),
  ).toBeVisible();
  await expect(tissue.getByRole("link", { name: "Source repository" })).toHaveAttribute(
    "href",
    "https://github.com/matthiaskoenig/glucose-liver",
  );
  await expect(page.getByTestId("repository-card")).toHaveCount(0);
  publishCatalog();
  await expect(page.getByTestId("repository-card")).toHaveCount(3);
  const packages = page.getByTestId("examples-package-filter");
  await packages.selectOption("unknown");
  await expect(page.getByTestId("repository-card")).toHaveCount(1);
  await expect(page.getByTestId("repository-card")).toContainText("unindexed packages");
  await packages.selectOption("core");
  await expect(page.getByTestId("repository-card")).toHaveCount(1);
  await expect(page.getByTestId("repository-card")).toContainText("A whole-body model");
  await page.getByTestId("examples-category-tissue").click();
  await page.getByTestId("examples-filter").fill("no such model");
  await expect(page.getByTestId("examples-empty")).toBeVisible();
  await page.getByTestId("examples-clear").click();
  await expect(page.getByTestId("repository-card")).toHaveCount(3);
});

test("opens indexed immutable archives and offers choices for multiple files", async ({ page }) => {
  const single = release("pbpk-test", ["model.omex"]);
  const multiple = release("tissue-test", ["liver.omex", "fasted.omex"]);
  const catalog = repositories.map((model, index) => ({
    ...model,
    release: index === 0 ? single : multiple,
  }));
  await page.route("**/data/repositories.json", (route) => route.fulfill({ json: catalog }));
  const model = readFileSync(
    new URL("../../public/data/models/examples/BIOMD0000000012_urn.xml", import.meta.url),
  );
  await page.route("https://github.com/example/**/releases/download/**", (route) =>
    route.fulfill({
      contentType: "application/xml",
      body: model,
      headers: { "Access-Control-Allow-Origin": "*" },
    }),
  );
  await page.goto("/examples");
  const pbpk = page.locator('[data-repository="pbpk-test"]');
  await expect(pbpk.getByRole("link", { name: "Project site" })).toHaveAttribute(
    "href",
    repositories[0]!.website!,
  );
  await pbpk.getByTestId("repository-open").click();
  await expectReport(page);
  expect(
    new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("url"),
  ).toBe(single.assets[0]!.url);
  await page.goto("/examples");
  const tissue = page.locator('[data-repository="tissue-test"]');
  await tissue.getByTestId("repository-open").click();
  await expect(tissue.getByTestId("repository-asset")).toHaveCount(2);
  await expect(tissue.getByTestId("repository-release")).toHaveAttribute(
    "href",
    multiple.releaseUrl,
  );
  await tissue.getByRole("link", { name: "fasted.omex" }).click();
  await expectReport(page);
  expect(
    new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("url"),
  ).toBe(multiple.assets[1]!.url);
});

test("labels a cached release and offers its SBML model file", async ({ page }) => {
  await page.route("**/data/repositories.json", (route) =>
    route.fulfill({
      json: repositories.map((model) => ({
        ...model,
        release: release(model.id, ["liver.xml"], { stale: true }),
      })),
    }),
  );
  await page.goto("/examples");
  const tissue = page.locator('[data-repository="tissue-test"]');
  await tissue.getByTestId("repository-open").click();
  await expect(tissue.getByTestId("repository-assets")).toContainText("cached release v2.1.0");
  await expect(tissue.getByTestId("repository-assets")).toContainText("model file");
  await expect(tissue.getByText("SBML", { exact: true })).toBeVisible();
  await expect(tissue.getByRole("link", { name: "liver.xml" })).toBeVisible();
  await expect(page).toHaveURL(/\/examples$/);
});

test("keeps package badges and opened files on the same indexed release snapshot", async ({
  page,
}) => {
  const catalog = repositories.map((model) => ({
    ...model,
    packages: ["fbc"],
    release: release(model.id, ["liver.omex", "fasted.omex"]),
  }));
  let reads = 0;
  await page.route("**/data/repositories.json", (route) => {
    reads++;
    return route.fulfill({ json: catalog });
  });
  await page.goto("/examples");
  for (const model of catalog) {
    const card = page.locator(`[data-repository="${model.id}"]`);
    await expect(card.getByText("fbc", { exact: true })).toBeVisible();
    await card.getByTestId("repository-open").click();
    await expect(card.getByTestId("repository-asset")).toHaveCount(2);
    await expect(card.getByText("fbc", { exact: true })).toBeVisible();
  }
  expect(reads).toBe(1);
});
