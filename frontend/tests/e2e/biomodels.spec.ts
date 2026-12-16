import { readFileSync } from "node:fs";

import { expect, test, type Page } from "./test";

import { expectReport } from "./helpers";

const BASE = "https://www.biomodels.org";
const ID = "BIOMD0000000012";
const MODEL = "MODEL1006230012";
const FILE = `${BASE}/model/download/${ID}?filename=BIOMD0000000012_url.xml`;
const CURATED = 'curationstatus:"Manually curated"';

function hit(id: string, name: string) {
  return { id, name, format: "SBML", url: `${BASE}/${id}` };
}

function result(models: ReturnType<typeof hit>[], offset = 0, total = models.length) {
  return { models, matches: total, offset };
}

const detail = {
  ...hit(ID, "Elowitz2000 - Repressilator"),
  description: "A description from the BioModels model record.",
  curation: "curated",
  formatVersion: "L2V3",
  publication: {
    title: "A synthetic oscillatory network of transcriptional regulators.",
    journal: "Nature",
    year: 2000,
    url: "https://pubmed.ncbi.nlm.nih.gov/10659856/",
  },
  annotations: [{ resource: "Taxonomy", accession: "562", name: "Escherichia coli" }],
  files: [{ name: "BIOMD0000000012_url.xml", format: "SBML", url: FILE, size: 43901 }],
};

const providerDetail = {
  submissionId: MODEL,
  publicationId: ID,
  name: detail.name,
  description: detail.description,
  format: { name: "SBML", version: "L2V3" },
  curationStatus: "CURATED",
  publication: { ...detail.publication, type: "PubMed ID", accession: "10659856" },
  modelLevelAnnotations: detail.annotations,
  files: { main: [{ name: "BIOMD0000000012_url.xml", fileSize: 43901 }], additional: [] },
};
async function serveReport(page: Page): Promise<void> {
  const model = readFileSync(
    new URL("../../public/data/models/examples/BIOMD0000000012_urn.xml", import.meta.url),
  );
  await page.route(`${BASE}/model/download/**`, (route) =>
    route.fulfill({
      contentType: "application/xml",
      body: model,
      headers: { "Access-Control-Allow-Origin": "*" },
    }),
  );
}

async function openBioModels(page: Page) {
  await page.goto("/examples");
  const input = page.getByTestId("examples-filter");
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  await page.getByTestId("examples-category-biomodels").click();
  await expect(page.getByTestId("biomodels-submit")).toBeEnabled();
  return input;
}

test("browses curated ODE models without search terms and opens a model beyond the first 50", async ({
  page,
}) => {
  await page.route(`${BASE}/**`, (route) => route.abort());
  const catalog = JSON.parse(
    readFileSync(new URL("../../public/data/biomodels.json", import.meta.url), "utf8"),
  ) as { models: { id: string; name: string }[] };
  expect(catalog.models.length).toBeGreaterThan(1000);

  const input = await openBioModels(page);
  await expect(input).toHaveValue("");
  await expect(page.getByTestId("biomodels-curation")).toHaveValue("curated");
  await expect(page.getByTestId("biomodels-approach")).toHaveValue("ode");
  for (const offset of [0, 20, 40, 60]) {
    if (offset) await page.getByRole("button", { name: "Next BioModels page" }).click();
    await expect(page.getByTestId("biomodels-result-count")).toHaveText(
      `${offset + 1}–${offset + 20} of ${catalog.models.length.toLocaleString()} public models`,
    );
  }
  const later = catalog.models[60]!;
  expect(Number(later.id.slice(5))).toBeGreaterThan(50);
  await page.getByRole("button", { name: later.name, exact: true }).click();
  await page.getByTestId("biomodels-open").first().click();
  await expectReport(page);
  await expect(page.getByTestId("error-state")).toHaveCount(0);
});

test("browsing filters fit a phone and allow other curation statuses and approaches", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const requests: URLSearchParams[] = [];
  await page.route(`${BASE}/search?**`, async (route) => {
    requests.push(new URL(route.request().url()).searchParams);
    await route.fulfill({ json: result([hit(ID, detail.name)]) });
  });
  const input = await openBioModels(page);
  await expect(page.getByTestId("biomodels-result-count")).toBeVisible();
  expect(await page.evaluate<number>("document.documentElement.scrollWidth - innerWidth")).toBe(0);
  await page.getByTestId("biomodels-curation").selectOption("non-curated");
  await page.getByTestId("biomodels-approach").selectOption("all");
  await input.press("Enter");
  await expect(page.getByTestId("biomodels-result-count")).toBeVisible();
  expect(requests.at(-1)?.get("query")).toBe('curationstatus:"Non-curated"');
  await page.getByTestId("biomodels-curation").selectOption("all");
  await page.getByTestId("biomodels-submit").click();
  await expect(page.getByTestId("biomodels-result-count")).toBeVisible();
  expect(requests.at(-1)?.get("query")).toBe("*:*");
});

test("submits BioModels search explicitly, rejects stale results, and previews a later page", async ({
  page,
}) => {
  const requests: URLSearchParams[] = [];
  let releaseOld!: () => void;
  const older = new Promise<void>((resolve) => {
    releaseOld = resolve;
  });
  await page.route("https://www.biomodels.org/search?**", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    requests.push(params);
    if (params.get("query")?.includes("(previous)")) {
      await older;
      await route.fulfill({ json: result([hit(MODEL, "Stale result")]) }).catch(() => {});
      return;
    }
    const offset = Number(params.get("offset"));
    await route.fulfill({
      json: result([offset ? hit(ID, detail.name) : hit(MODEL, "Public model")], offset, 21),
    });
  });
  await page.route(`${BASE}/${ID}?format=json`, (route) => route.fulfill({ json: providerDetail }));
  await serveReport(page);

  const input = await openBioModels(page);
  await page.getByTestId("biomodels-approach").selectOption("all");
  await input.fill("previous");
  await expect(page.getByTestId("biomodels-submit")).toBeEnabled();
  expect(requests).toHaveLength(0);
  await input.press("Enter");
  await expect.poll(() => requests.length).toBe(1);
  await input.fill("publication title");
  await page.getByTestId("biomodels-curation").selectOption("curated");
  await page.getByTestId("biomodels-submit").click();
  await expect(page.getByTestId("biomodels-result-count")).toHaveText("1–20 of 21 public models");
  releaseOld();
  await page.getByRole("button", { name: "Next BioModels page" }).click();
  await expect(page.getByTestId("biomodels-result-count")).toHaveText("21–21 of 21 public models");
  expect(requests.map((params) => [params.get("query"), params.get("offset")])).toEqual([
    [`(previous) AND ${CURATED}`, "0"],
    [`(publication title) AND ${CURATED}`, "0"],
    [`(publication title) AND ${CURATED}`, "20"],
  ]);
  await expect(page.getByText("Stale result")).toHaveCount(0);
  await page.getByTestId("biomodels-result").click();
  const preview = page.getByTestId("biomodels-preview");
  await expect(preview.getByTestId("biomodels-publication")).toContainText(
    detail.publication.title,
  );
  await expect(preview.getByRole("list", { name: "Model annotations" })).toContainText(
    "Escherichia coli",
  );
  await preview.getByTestId("biomodels-open").first().click();
  await expectReport(page);
  await expect(page).toHaveURL(/\/report$/);
});

test("an exact identifier bypasses text search and retries an unavailable lookup", async ({
  page,
}) => {
  let attempts = 0;
  let searches = 0;
  await page.route("**/data/biomodels.json", (route) => route.fulfill({ json: { models: [] } }));
  await page.route("https://www.biomodels.org/search?**", async (route) => {
    searches++;
    await route.fulfill({ json: result([]) });
  });
  await page.route(`${BASE}/${ID}?format=json`, async (route) => {
    attempts++;
    await route.fulfill(
      attempts === 1
        ? {
            status: 503,
            json: { errors: ["BioModels is temporarily unavailable."], warnings: [], info: {} },
          }
        : { json: providerDetail },
    );
  });
  await serveReport(page);
  const input = await openBioModels(page);
  await input.fill(ID.toLowerCase());
  await expect(page.getByTestId("biomodels-submit")).toHaveText("Open model ID");
  await input.press("Enter");
  const preview = page.getByTestId("biomodels-preview");
  await expect(preview.getByRole("status")).toContainText("cannot be reached directly");
  await preview.getByRole("button", { name: "Retry" }).click();
  await expectReport(page);
  expect(attempts).toBe(2);
  expect(searches).toBe(0);
  await expect(page).toHaveURL(/\/report$/);
});
