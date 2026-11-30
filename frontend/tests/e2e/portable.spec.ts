import { readFileSync } from "node:fs";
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
    await page.getByTestId("validation-not-requested").click();
    await expect(page.getByTestId("validation-warnings")).toHaveText("37 warnings", {
      timeout: 30_000,
    });
    await page.getByTestId("equations-mode").selectOption("reports");
    await page.getByTestId("equations-format").selectOption("antimony");
    await expect(page.getByTestId("equations-code-text")).toContainText("model *BIOMD0000000012", {
      timeout: 30_000,
    });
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
