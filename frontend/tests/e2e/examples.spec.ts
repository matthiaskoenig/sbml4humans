import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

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

test("an unknown example shows the api error", async ({ page }) => {
  await page.goto("/examples/nope");
  await expect(page.getByTestId("error-message")).toHaveText(
    "The requested source does not exist or has expired.",
  );
  // The public API omits identifiers and tracebacks from its error response.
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
  await page.route("**/api/example-catalog", async (route) => {
    await catalogReady;
    await route.fulfill({ json: { repositories } });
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

test("resolves releases on demand and opens the selected immutable archive", async ({ page }) => {
  let requested = 0;
  const single = release("pbpk-test", ["model.omex"]);
  const multiple = release("tissue-test", ["liver.omex", "fasted.omex"]);
  await page.route("**/api/example-catalog", (route) => route.fulfill({ json: { repositories } }));
  await page.route("**/api/example-catalog/*/latest", (route) => {
    requested++;
    const isSingle = route.request().url().includes("/pbpk-test/");
    return route.fulfill({ json: isSingle ? single : multiple });
  });
  await page.route(/\/api\/url\?/, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: readFileSync(new URL("../fixtures/repressilator.json", import.meta.url), "utf8"),
    }),
  );
  await page.route(/\/api\/validation\/url\?/, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: readFileSync(
        new URL("../fixtures/validation-repressilator.json", import.meta.url),
        "utf8",
      ),
    }),
  );
  await page.goto("/examples");
  const pbpk = page.locator('[data-repository="pbpk-test"]');
  await expect(pbpk.getByRole("link", { name: "Project site" })).toHaveAttribute(
    "href",
    repositories[0]!.website!,
  );
  await expect(pbpk.getByRole("link", { name: "Latest release" })).toHaveAttribute(
    "href",
    `${repositories[0]!.repository}/releases/latest`,
  );
  expect(requested).toBe(0);
  await pbpk.getByTestId("repository-open").click();
  await expectReport(page);
  expect(new URL(page.url()).searchParams.get("url")).toBe(single.assets[0]!.url);
  expect(requested).toBe(1);

  await page.goto("/examples");
  const tissue = page.locator('[data-repository="tissue-test"]');
  await tissue.getByTestId("repository-open").click();
  await expect(tissue.getByTestId("repository-asset")).toHaveCount(2);
  await expect(tissue.getByTestId("repository-release")).toHaveAttribute(
    "href",
    multiple.releaseUrl,
  );
  await expect(page).toHaveURL(/\/examples$/);
  await tissue.getByRole("link", { name: "fasted.omex" }).click();
  await expectReport(page);
  expect(new URL(page.url()).searchParams.get("url")).toBe(multiple.assets[1]!.url);
  expect(requested).toBe(2);
});

test("labels a cached release and offers its SBML model file", async ({ page }) => {
  await page.route("**/api/example-catalog", (route) => route.fulfill({ json: { repositories } }));
  await page.route("**/api/example-catalog/tissue-test/latest", (route) =>
    route.fulfill({ json: release("tissue-test", ["liver.xml"], { stale: true }) }),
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

test("package badges follow the exact release assets they were measured against", async ({
  page,
}) => {
  const names = ["liver.omex", "fasted.omex"];
  const catalog = repositories.map((model) => ({
    ...model,
    packages: ["fbc"],
    release: release(model.id, names),
  }));
  await page.route("**/api/example-catalog", (route) =>
    route.fulfill({ json: { repositories: catalog } }),
  );
  const reordered = release(catalog[0]!.id, [...names].reverse());
  const retagged = release(catalog[1]!.id, names, { tag: "v2.2.0" });
  const changed = release(catalog[2]!.id, names);
  changed.assets[0]!.size += 1;
  const resolutions = [reordered, retagged, changed];
  for (const [index, model] of catalog.entries()) {
    await page.route(`**/api/example-catalog/${model.id}/latest`, (route) =>
      route.fulfill({ json: resolutions[index]! }),
    );
  }

  await page.goto("/examples");
  for (const [index, model] of catalog.entries()) {
    const card = page.locator(`[data-repository="${model.id}"]`);
    const badge = card.getByText("fbc", { exact: true });
    await expect(badge).toBeVisible();
    await card.getByTestId("repository-open").click();
    await expect(card.getByTestId("repository-asset")).toHaveCount(2);
    if (index === 0) {
      await expect(badge).toBeVisible();
    } else {
      await expect(badge).toHaveCount(0);
      await expect(card.getByText("Packages unknown", { exact: true })).toBeVisible();
    }
  }
});
