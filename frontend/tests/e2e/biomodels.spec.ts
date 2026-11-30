import { readFileSync } from "node:fs";

import { expect, test, type Page } from "@playwright/test";

import { expectReport } from "./helpers";

const BASE = "https://www.biomodels.org";
const ID = "BIOMD0000000012";
const MODEL = "MODEL1006230012";
const FILE = `${BASE}/model/download/${ID}?filename=BIOMD0000000012_url.xml`;
const SNAPSHOT = "abcdefghijklmnopqrstuv";

function hit(id: string, name: string) {
  return { id, name, format: "SBML", url: `${BASE}/${id}` };
}

function result(models: ReturnType<typeof hit>[], offset = 0, total = models.length) {
  return { models, offset, total, pageSize: 20 };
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

async function serveReport(page: Page): Promise<void> {
  const report = readFileSync(new URL("../fixtures/repressilator.json", import.meta.url), "utf8");
  const validation = readFileSync(
    new URL("../fixtures/validation-repressilator.json", import.meta.url),
    "utf8",
  );
  await page.route("**/api/url?**", (route) => {
    expect(new URL(route.request().url()).searchParams.get("url")).toBe(FILE);
    return route.fulfill({
      contentType: "application/json",
      body: report,
      headers: { "X-SBML4Humans-Source": SNAPSHOT },
    });
  });
  await page.route("**/api/validation/url?**", (route) => {
    const query = new URL(route.request().url()).searchParams;
    expect(query.get("url")).toBe(FILE);
    expect(query.get("snapshot")).toBe(SNAPSHOT);
    return route.fulfill({ contentType: "application/json", body: validation });
  });
}

async function openBioModels(page: Page) {
  await page.goto("/examples");
  const input = page.getByTestId("examples-filter");
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  await page.getByTestId("examples-category-biomodels").click();
  return input;
}

test("submits BioModels search explicitly, rejects stale results, and previews a later page", async ({
  page,
}) => {
  const requests: URLSearchParams[] = [];
  let releaseOld!: () => void;
  const older = new Promise<void>((resolve) => {
    releaseOld = resolve;
  });
  await page.route("**/api/biomodels/search?**", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    requests.push(params);
    if (params.get("q") === "previous") {
      await older;
      await route.fulfill({ json: result([hit(MODEL, "Stale result")]) }).catch(() => {});
      return;
    }
    const offset = Number(params.get("offset"));
    await route.fulfill({
      json: result([offset ? hit(ID, detail.name) : hit(MODEL, "Public model")], offset, 21),
    });
  });
  await page.route(`**/api/biomodels/${ID}`, (route) => route.fulfill({ json: detail }));
  await serveReport(page);

  const input = await openBioModels(page);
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
  expect(
    requests.map((params) => [params.get("q"), params.get("offset"), params.get("curation")]),
  ).toEqual([
    ["previous", "0", "all"],
    ["publication title", "0", "curated"],
    ["publication title", "20", "curated"],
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
  await preview.getByTestId("biomodels-open").click();
  await expectReport(page);
  await expect(page).toHaveURL(/\/report$/);
});

test("an exact identifier bypasses text search and retries an unavailable lookup", async ({
  page,
}) => {
  let attempts = 0;
  let searches = 0;
  await page.route("**/api/biomodels/search?**", async (route) => {
    searches++;
    await route.fulfill({ json: result([]) });
  });
  await page.route(`**/api/biomodels/${ID}`, async (route) => {
    attempts++;
    await route.fulfill(
      attempts === 1
        ? {
            status: 503,
            json: { errors: ["BioModels is temporarily unavailable."], warnings: [], info: {} },
          }
        : { json: detail },
    );
  });
  await serveReport(page);
  const input = await openBioModels(page);
  await input.fill(ID.toLowerCase());
  await expect(page.getByTestId("biomodels-submit")).toHaveText("Open model ID");
  await input.press("Enter");
  const preview = page.getByTestId("biomodels-preview");
  await expect(preview.getByRole("status")).toContainText("temporarily unavailable");
  await preview.getByRole("button", { name: "Retry" }).click();
  await expectReport(page);
  expect(attempts).toBe(2);
  expect(searches).toBe(0);
  await expect(page).toHaveURL(/\/report$/);
});
