import { readFileSync } from "node:fs";
import { expect, test } from "./test";
import { expectReport, paste } from "./helpers";

const model = readFileSync(new URL("../../../tests/data/decay.cellml", import.meta.url), "utf8");

test.use({
  launchOptions: {
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});

test("a CellML file opens locally and exports through the same converted model", async ({
  page,
}) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) requests.push(request.url());
  });
  await page.goto("/");
  await expect(page.getByTestId("file-input")).toHaveAttribute("accept", /\.cellml/);
  await page.getByTestId("file-input").setInputFiles({
    name: "decay.cellml",
    mimeType: "application/xml",
    buffer: Buffer.from(model),
  });
  await expectReport(page);
  await expect(page.getByTestId("conversion-notice")).toContainText("CellML 2.0");
  await expect(page.getByTestId("conversion-notice")).toContainText("sbml2cellml 0.6.0");
  await expect(page.getByTestId("equations-odeSystem").getByTestId("equations-count")).toHaveText(
    "1",
  );
  expect(requests).toEqual([]);
  await expect(page.getByTestId("network-kind")).toHaveValue("kinetic");
  await expect(page.getByTestId("network-counts")).not.toContainText("0 nodes");
  await page.getByTestId("equations-mode").selectOption("code");
  await expect(page.getByTestId("equations-code-filename")).toHaveText("decay.py");
  await expect(page.getByTestId("equations-code-error")).toHaveCount(0);
});

test("CellML source versions and conversion warnings remain visible", async ({ page }) => {
  for (const version of ["1.0", "1.1", "2.0"]) {
    const warned = model
      .replace("2.0#", `${version}#`)
      .replace(
        '<variable name="t"',
        '<variable name="unset" units="dimensionless"/><variable name="t"',
      );
    await paste(page, warned);
    await expect(page.getByTestId("conversion-notice")).toContainText(`CellML ${version}`);
    const warnings = page.getByTestId("conversion-warnings");
    await expect(warnings).toHaveAttribute("open", "");
    await expect(warnings).toContainText("unset");
    await expect(page.getByTestId("equations-odeSystem").getByTestId("equations-count")).toHaveText(
      "1",
    );
  }
});

test("unresolved imports give a useful error without reading their source", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("untrusted.invalid")) requests.push(request.url());
  });
  await page.goto("/");
  await page.getByTestId("file-input").setInputFiles({
    name: "imports.cellml",
    mimeType: "application/xml",
    buffer: Buffer.from(
      '<model xmlns="http://www.cellml.org/cellml/2.0#" xmlns:xlink="http://www.w3.org/1999/xlink" name="imports"><import xlink:href="https://untrusted.invalid/private.cellml"><component name="x" component_ref="x"/></import></model>',
    ),
  });
  await expect(page.getByTestId("error-message")).toContainText(
    "Flatten the model with sbml2cellml",
  );
  expect(requests).toEqual([]);
});

test("Physiome collection has usable CellML cards, source links and explicit unavailable entries", async ({
  page,
}) => {
  await page.goto("/examples");
  await page.getByTestId("examples-format").selectOption("CellML");
  const section = page.getByTestId("examples-section-physiome");
  await expect(section.getByTestId("physiome-card")).toHaveCount(92);
  await expect(page.getByTestId("example-card")).toHaveCount(0);
  await expect(section.getByTestId("physiome-unavailable")).toContainText("8 collection entries");
  await page.getByTestId("examples-filter").fill("Noble");
  const card = section.locator('[data-physiome="2a6"]');
  await expect(card).toBeVisible();
  await expect(card).toContainText("CellML");
  await expect(card.getByRole("link", { name: "Source & citation" })).toHaveAttribute(
    "href",
    "https://models.physiomeproject.org/e/2a6",
  );
  const target = new URL(
    (await card.getByTestId("physiome-open").getAttribute("href"))!,
    "http://localhost",
  );
  const route = new URL(target.hash.slice(1), "https://static.example");
  expect(route.pathname).toBe("/report");
  expect(route.searchParams.get("url")).toContain(
    "/@@rawfile/c70f8962407db00673f1fdcac9f35a2593781c17/noble_1962.cellml",
  );
  await expect(card.getByTestId("physiome-open").locator("img")).toHaveCount(1);
});
