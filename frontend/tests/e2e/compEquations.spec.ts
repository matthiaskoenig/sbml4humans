import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { expectReport, focusTables, paste, query } from "./helpers";

const source = readFileSync(
  new URL("../../../backend/tests/data/standard_comp.xml", import.meta.url),
  "utf8",
);

test("definition links synchronize selection and equations, including nested definitions and reports", async ({
  page,
}) => {
  await paste(page, source);
  await focusTables(page);
  await page.locator('tbody tr[data-pk="parent/Submodel:instance_a"] td').first().click();
  const link = page.getByTestId("submodel-open-definition");
  await expect(link).toHaveAttribute("href", /model=standard_decay/);
  await link.click();
  await expect.poll(() => query(page, "model")).toBe("standard_decay");
  await expect(page.getByTestId("inspector-id")).toHaveText("standard_decay");
  await expect(page.getByTestId("model-select")).toHaveValue("standard_decay");
  await page.getByTestId("view-equations").click();
  const equations = page.getByTestId("equations-view");
  await expect(
    equations.getByTestId("equations-odeSystem").getByTestId("equations-count"),
  ).toHaveText("1");
  await expect(equations.locator('[data-equation-of="standard_decay/Parameter:x"]')).toBeVisible();
  await expect(page.getByTestId("math-definition-scope")).toBeVisible();
  await page.getByTestId("equations-tab-reports").click();
  await page.getByTestId("equations-format").selectOption("markdown");
  await expect(page.getByTestId("equations-code-text")).toContainText("standard_decay");
  await expect(page.getByTestId("equations-code-text")).not.toContainText("clock_scale");
  await page.getByTestId("equations-format").selectOption("antimony");
  await expect(page.getByTestId("equations-code-text")).toContainText("model *standard_decay()");
  await expect(page.getByTestId("equations-code-text")).not.toContainText("standard_nested");
  await page.getByTestId("equations-tab-math").click();
  await page.getByTestId("model-select").selectOption("standard_nested");
  await expect(
    equations.getByTestId("equations-odeSystem").getByTestId("equations-count"),
  ).toHaveText("1");
  await page.getByTestId("model-select").selectOption("parent");
  await expect(
    equations.getByTestId("equations-odeSystem").getByTestId("equations-count"),
  ).toHaveText("3");
  await expect(page.getByTestId("math-definition-scope")).toHaveCount(0);
});

test("bookmarked canonical definition selections infer their model without a model query", async ({
  page,
  request,
}) => {
  const response = await request.post("/api/upload", {
    multipart: {
      source: {
        name: "standard_comp.xml",
        mimeType: "application/xml",
        buffer: Buffer.from(source),
      },
    },
  });
  expect(response.ok()).toBe(true);
  const uploaded = (await response.json()) as { id: string };
  await page.goto(
    `/report?upload=${uploaded.id}&pk=${encodeURIComponent("standard_decay/Model:standard_decay")}&view=equations`,
  );
  await expectReport(page);
  await expect(page.getByTestId("model-select")).toHaveValue("standard_decay");
  await expect(page.getByTestId("equations-odeSystem").getByTestId("equations-count")).toHaveText(
    "1",
  );
  await expect(page.getByTestId("inspector-id")).toHaveText("standard_decay");
});
