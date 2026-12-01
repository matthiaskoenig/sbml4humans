import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "./test";
import { expectReport } from "./helpers";
import { portableReport } from "./portable";

test.use({
  launchOptions: {
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});

test("a standalone report validates and exports offline without a service", async ({
  page,
  context,
}) => {
  const portable = portableReport(
    new URL("../../public/data/models/examples/BIOMD0000000012_urn.xml", import.meta.url).pathname,
  );
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await context.setOffline(true);
  try {
    await page.goto(portable.url);
    await expectReport(page);
    await expect(page.getByTestId("network-canvas").locator("canvas")).toBeVisible();
    await expect(page.locator("#sbml4humans-assets, #sbml4humans-source")).toHaveCount(0);
    const libraries = () =>
      page.evaluate(() =>
        performance
          .getEntriesByType("mark")
          .map((mark) => mark.name)
          .filter((name) => name.startsWith("sbml4humans:wasm:")),
      );
    await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 1", { timeout: 60_000 });
    const startup = await libraries();
    expect(startup).toHaveLength(4);
    for (const library of ["sbml4humans-core", "compiler", "engine", "mathlib"])
      expect(startup.filter((name) => name.includes(`${library}-`))).toHaveLength(1);
    const idHeader = page.getByTestId("table-Species").locator('thead th[aria-label="id"]');
    await idHeader.hover();
    await idHeader.getByTestId("help-button").click();
    await expect(page.getByTestId("help-required-badge")).toHaveText("required");
    await expect(page.getByTestId("help-package")).toHaveText("SBML Core");
    await expect(page.getByTestId("help-overview")).toContainText("species");
    await page.getByTestId("help-close").click();
    expect(await libraries()).toEqual(startup);
    await page.getByTestId("validation-not-requested").click();
    await expect(page.getByTestId("validation-warnings")).toHaveText("37 warnings", {
      timeout: 30_000,
    });
    const validated = await libraries();
    expect(validated).toHaveLength(startup.length + 1);
    expect(validated.filter((name) => name.includes("sbml4humans_validation-"))).toHaveLength(1);
    await page.getByTestId("equations-mode").selectOption("reports");
    await page.getByTestId("equations-format").selectOption("antimony");
    await expect(page.getByTestId("equations-code-text")).toContainText("model *BIOMD0000000012", {
      timeout: 30_000,
    });
    const converted = await libraries();
    expect(converted).toHaveLength(validated.length + 1);
    expect(converted.filter((name) => name.includes("antimony-"))).toHaveLength(1);
    await page.getByTestId("equations-format").selectOption("markdown");
    await expect(page.getByTestId("equations-code-text")).toContainText("BIOMD0000000012");
    await page.getByTestId("equations-mode").selectOption("code");
    await page.getByTestId("equations-format").selectOption("python");
    await expect(page.getByTestId("equations-code-text")).toContainText("def f_dxdt(");
    const downloading = page.waitForEvent("download");
    await page.getByTestId("equations-code-download").click();
    const download = await downloading;
    expect(readFileSync((await download.path())!, "utf8")).toContain("def f_dxdt(");
    expect(errors).toEqual([]);
  } finally {
    portable.cleanup();
  }
});

test("a damaged embedded payload produces a visible error without an unhandled rejection", async ({
  page,
  context,
}) => {
  const portable = portableReport(
    new URL("../../public/data/models/examples/BIOMD0000000012_urn.xml", import.meta.url).pathname,
  );
  const path = fileURLToPath(portable.url);
  writeFileSync(
    path,
    readFileSync(path, "utf8").replace(
      /(<script id="sbml4humans-source" type="application\/json">)[^<]*(<\/script>)/,
      '$1{"name":"model.xml","content":"invalid gzip"}$2',
    ),
  );
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await context.setOffline(true);
  try {
    await page.goto(portable.url);
    await expect(page.getByTestId("error-message")).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    portable.cleanup();
  }
});
