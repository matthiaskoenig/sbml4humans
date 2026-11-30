import { readFileSync } from "node:fs";

import { expect, test, type Page } from "@playwright/test";

import {
  expectReport,
  fanOut,
  focusTables,
  focusView,
  openExample,
  paste,
  query,
  search,
} from "./helpers";

const REPRESSILATOR = "BIOMD0000000012";

test.use({
  launchOptions: {
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});

function examplePython(responseUrl: string): boolean {
  const url = new URL(responseUrl);
  return (
    url.pathname.endsWith(`/api/ode/examples/${REPRESSILATOR}`) &&
    url.searchParams.get("format") === "python"
  );
}

async function codeBytes(page: Page, url: string): Promise<Buffer> {
  // Chromium's page response does not expose the body of this compressed attachment.
  const response = await page.request.get(url);
  await expect(response).toBeOK();
  return response.body();
}

test("the equations of a model, linked to the inspector", async ({ page }) => {
  await openExample(page, REPRESSILATOR);
  await page.getByTestId("view-equations").click();
  await expect.poll(() => query(page, "view")).toBe("equations");
  const view = page.getByTestId("equations-view");
  await expect(view.getByTestId("equations-odeSystem").getByTestId("equations-count")).toHaveText(
    "6",
  );
  await expect(
    view.getByTestId("equations-reactionRates").getByTestId("equations-count"),
  ).toHaveText("12");
  await expect(
    view.getByTestId("equations-odeAssignments").getByTestId("equations-count"),
  ).toHaveText("9");
  // the types filter the tables, they are no entries of the bar next to the equations
  await expect(page.getByTestId("bar-type-Species")).toHaveCount(0);

  // a symbol of an equation opens its element in the inspector
  await view.locator('[data-pk="BIOMD0000000012/Reaction:Reaction1"]').first().click();
  await expect.poll(() => query(page, "pk")).toBe("BIOMD0000000012/Reaction:Reaction1");
  await expect(page.getByTestId("inspector-id")).toHaveText("Reaction1");
  await expect(view.locator('[data-equation-of="BIOMD0000000012/Reaction:Reaction1"]')).toHaveClass(
    /bg-selected/,
  );

  // a reload keeps the view and the selection
  await page.reload();
  await expectReport(page);
  await expect(page.getByTestId("equations-view")).toBeVisible();

  // Shared search keeps the focused equations and the selected element in view.
  await search(page, "PX");
  await expect(view).toBeVisible();
  expect(query(page, "view")).toBe("equations");
  expect(query(page, "pk")).toBe("BIOMD0000000012/Reaction:Reaction1");
});

test("the inspector of a species shows its equation and opens it in the view", async ({ page }) => {
  await page.goto(
    `/examples/${REPRESSILATOR}?view=tables&pk=${encodeURIComponent("BIOMD0000000012/Species:X")}`,
  );
  await expectReport(page);
  const block = page.getByTestId("equation-block");
  await expect(block.getByTestId("equation-row")).toHaveCount(1);
  await block.getByTestId("equation-block-show").click();
  await expect.poll(() => query(page, "view")).toBe("equations");
  await expect(
    page.getByTestId("equations-view").locator('[data-equation-of="BIOMD0000000012/Species:X"]'),
  ).toHaveClass(/bg-selected/);
  await expect(block.getByTestId("equation-block-show")).toHaveCount(0);
});

test("the code of the equations in tabs, kept in the url", async ({ page }) => {
  await page.goto(`/examples/${REPRESSILATOR}?view=equations`);
  await expectReport(page);
  const view = page.getByTestId("equations-view");
  // the math reads from the definitions to the system
  const sections = view.locator("section[data-testid^=equations-]");
  await expect(sections).toHaveCount(3);
  expect(
    await sections.evaluateAll((all) => all.map((s) => s.getAttribute("data-testid"))),
  ).toEqual(["equations-odeAssignments", "equations-reactionRates", "equations-odeSystem"]);

  await page.getByTestId("equations-tab-code").click();
  await page.getByTestId("equations-format").selectOption("julia");
  await expect.poll(() => query(page, "code")).toBe("julia");
  await expect(page.getByTestId("equations-code-text")).toContainText("function f!(dx, x, p, t)");
  await expect(page.getByTestId("equations-code-filename")).toHaveText("BIOMD0000000012.jl");
  await expect(view.getByTestId("equation-row")).toHaveCount(0);
  // a reload keeps the tab
  await page.reload();
  await expectReport(page);
  await expect(page.getByTestId("equations-tab-code")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("equations-code-text")).toContainText("function f!(dx, x, p, t)");
  // the arrow keys move between the tabs
  await page.getByTestId("equations-format").selectOption("r");
  await expect.poll(() => query(page, "code")).toBe("r");
  await page.getByTestId("equations-format").selectOption("diffrax");
  await expect.poll(() => query(page, "code")).toBe("diffrax");
  await expect(page.getByTestId("equations-code-text")).toContainText("import jax");
  await expect(page.getByTestId("equations-code-filename")).toHaveText("BIOMD0000000012.py");
  await page.getByTestId("equations-tab-math").click();
  await expect.poll(() => query(page, "code")).toBeNull();
  await expect(view.getByTestId("equation-row").first()).toBeVisible();
});

test("the code downloads and copies the ODE system without the simulator", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const source = page.waitForResponse((response) => examplePython(response.url()));
  const pk = `${REPRESSILATOR}/Reaction:Reaction1`;
  await page.goto(
    `/examples/${REPRESSILATOR}?view=equations&code=python&pk=${encodeURIComponent(pk)}`,
  );
  await expectReport(page);
  const view = page.getByTestId("equations-code-text");
  await expect(view).toContainText("def f_dxdt(");
  await expect(view.locator(`[data-pk=${JSON.stringify(pk)}]`).first()).not.toHaveCSS(
    "background-color",
    "rgba(0, 0, 0, 0)",
  );
  const original = await codeBytes(page, (await source).url());
  const downloading = page.waitForEvent("download");
  await page.getByTestId("equations-code-download").click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("BIOMD0000000012.py");
  const downloaded = readFileSync((await download.path())!);
  expect(downloaded.equals(original)).toBe(true);
  const code = original.toString("utf8");
  expect(code).toContain("def f_dxdt(");
  expect(code).not.toContain("def simulate(");
  await page.getByTestId("equations-code-copy").click();
  await expect(page.getByTestId("equations-code-copy")).toHaveText("Copied");
  // an expression of the page, the tests are typed without the DOM
  expect(await page.evaluate("navigator.clipboard.readText()")).toBe(code);
  await expect(page.getByTestId("equations-code-sbmlsim-core")).toHaveAttribute(
    "href",
    "https://matthiaskoenig.github.io/sbmlsim-core/odes/",
  );
});

test("code follows the selected archive entry and caches each export", async ({ page }) => {
  const body = "./models/icg_body_flat.xml";
  const liver = "./models/icg_liver.xml";
  const requested: (string | null)[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith("/api/ode/examples/icg_model")) {
      requested.push(url.searchParams.get("location"));
    }
  });
  await page.goto("/examples/icg_model?view=equations&code=python");
  await expectReport(page);
  const entry = page.getByTestId("entry-select");
  const filename = page.getByTestId("equations-code-filename");
  await expect(entry).toHaveValue(body);
  await expect(filename).toHaveText("icg_body.py");

  await entry.selectOption(liver);
  await expect(filename).toHaveText("icg_liver.py");
  await expect.poll(() => query(page, "entry")).toBe(liver);

  await entry.selectOption(body);
  await expect(filename).toHaveText("icg_body.py");
  expect(requested).toEqual([body, liver]);
});

test("dashboard code numbers the source and highlights symbols selected in the network and table", async ({
  page,
}) => {
  let requests = 0;
  page.on("request", (request) => {
    if (examplePython(request.url())) requests++;
  });
  const source = page.waitForResponse((response) => examplePython(response.url()));
  await page.goto(`/examples/${REPRESSILATOR}?code=python`);
  await expectReport(page);
  const code = page.getByTestId("equations-code-text");
  const lines = code.getByTestId("equation-code-line");
  const numbers = code.getByTestId("equation-code-line-number");
  const sourceLines = (await codeBytes(page, (await source).url())).toString("utf8").split("\n");
  await expect(lines).toHaveCount(sourceLines.length);
  expect(
    await numbers.evaluateAll((all) => all.map((n) => n.getAttribute("data-line-number"))),
  ).toEqual(sourceLines.map((_, index) => String(index + 1)));
  await expect(numbers.first()).toHaveAttribute("aria-hidden", "true");
  await expect(lines.first()).toHaveCSS("font-size", "10px");
  await expect(lines.first()).toHaveCSS("line-height", "16px");
  expect(
    await code.evaluate((element) => {
      element.scrollLeft = 30;
      element.scrollTop = 30;
      return [element.scrollLeft > 0, element.scrollTop > 0];
    }),
  ).toEqual([true, true]);

  const px = `${REPRESSILATOR}/Species:PX`;
  const r1 = `${REPRESSILATOR}/Reaction:Reaction1`;
  const r10 = `${REPRESSILATOR}/Reaction:Reaction10`;
  const symbol = (pk: string) => `[data-pk=${JSON.stringify(pk)}]`;
  const clear = "rgba(0, 0, 0, 0)";
  await expect(page.getByTestId("network-canvas").locator("canvas")).toBeVisible({
    timeout: 30_000,
  });
  await page.getByTestId("network-options").click();
  await page.getByTestId("network-objects-toggle").click();
  await page
    .getByTestId("network-object")
    .and(page.locator(symbol(px)))
    .click();
  await expect(page.getByTestId("inspector-id")).toHaveText("PX");
  const pxDefinition = lines
    .filter({ hasText: "PX = x[0]" })
    .first()
    .locator(symbol(px))
    .filter({ hasText: /^PX$/ });
  await expect(pxDefinition).toHaveText("PX");
  await expect(pxDefinition).not.toHaveCSS("background-color", clear);

  const table = page.getByTestId("workspace-tables");
  await page.getByTestId("workspace-table-type").selectOption("Reaction");
  await table
    .locator(`tr${symbol(r1)} td`)
    .first()
    .click();
  await expect(page.getByTestId("inspector-id")).toHaveText("Reaction1");
  const derivative = lines.filter({ hasText: "-Reaction1 + Reaction10" });
  const selected = derivative.locator(symbol(r1));
  await expect(selected).toHaveText("Reaction1");
  await expect(selected).not.toHaveCSS("background-color", clear);
  const nearby = derivative.locator(symbol(r10));
  await expect(nearby).toHaveText("Reaction10");
  await expect(nearby).toHaveCSS("background-color", clear);
  await expect(pxDefinition).toHaveCSS("background-color", clear);

  const tau = `${REPRESSILATOR}/Parameter:tau_mRNA`;
  await page.getByTestId("workspace-table-type").selectOption("Parameter");
  await table
    .locator(`tr${symbol(tau)} td`)
    .first()
    .click();
  await expect(page.getByTestId("inspector-id")).toHaveText("tau_mRNA");
  const parameter = lines
    .filter({ hasText: "tau_mRNA = p[4]" })
    .first()
    .locator(symbol(tau))
    .filter({ hasText: /^tau_mRNA$/ });
  await expect(parameter).not.toHaveCSS("background-color", clear);
  const comment = lines.filter({ hasText: "2.0,  # tau_mRNA" });
  await expect(comment).toHaveCount(1);
  await expect(comment.locator(symbol(tau))).toHaveCount(0);
  expect(requests).toBe(1);
});

test("a concentration in a compartment whose size changes is diluted", async ({ page }) => {
  await openExample(page, "variable_compartment (variable_compartment.xml)");
  await page.getByTestId("view-equations").click();
  const view = page.getByTestId("equations-view");
  const s1 = view.locator('[data-equation-of="variable_compartment/Species:S1"]');
  // the ODE of S1 ends with the rate of the size of Vc, a link to the compartment
  await expect(s1.locator('[data-pk="variable_compartment/Compartment:Vc"]').last()).toBeVisible();
  // the rate of the size of Va, which has an assignment rule, is an assignment
  await expect(
    view
      .getByTestId("equations-odeAssignments")
      .locator('[data-equation-of="variable_compartment/Compartment:Va"]'),
  ).toHaveCount(2);
  await expect(view.getByTestId("equation-origin").filter({ hasText: "size rate" })).toHaveCount(1);
});

test("an algebraic rule renders as a residual and code explains its limitation", async ({
  page,
}) => {
  await openExample(page, "algebraic_rule (algebraic_rule.xml)");
  await page.getByTestId("view-equations").click();
  const residuals = page.getByTestId("equations-odeAlgebraic");
  await expect(residuals).toBeVisible();
  await expect(residuals.locator(".katex-html").first()).toContainText("0=");
  const notice = page.getByTestId("equations-unsupported");
  await expect(notice).toHaveCount(0);
  // code of a system without its algebraic rule would simulate another model
  const refusal = page.waitForResponse((response) => response.url().includes("/api/ode/examples/"));
  await page.getByTestId("equations-tab-code").click();
  expect((await refusal).status()).toBe(422);
  await expect(page.getByTestId("equations-code-error")).toBeVisible();
  // Only the executable template is limited; Math continues to render the residual.
  await expect(notice).toContainText("algebraic rule");
});

test("a reaction without an id keeps its report and shows the equation failure", async ({
  page,
}) => {
  const source = readFileSync(
    new URL("../../../backend/sbml4humans/resources/examples/minimal_model.xml", import.meta.url),
    "utf8",
  );
  expect(source).toContain('<reaction id="J0"');
  await paste(page, source.replace('<reaction id="J0"', "<reaction"));
  await focusView(page, "equations");
  await expect(page.getByTestId("equations-view").getByTestId("error-message")).toHaveText(
    "The id '' is not an SId and cannot be typeset.",
  );
  await page.getByTestId("view-tables").click();
  await expect(page.getByTestId("bar-type-Reaction")).toBeVisible();
});

test("a model which expands beyond the flattening keeps its elements and says why", async ({
  page,
}) => {
  // 3 KB of submodels of submodels expand to 222,268 elements, which no process can flatten
  await paste(page, fanOut(5, 10));
  await focusTables(page);
  await expect(page.getByTestId("bar-type-Submodel")).toBeVisible();
  await page.getByTestId("view-equations").click();
  const failure = page.getByTestId("equations-view").getByTestId("error-message");
  await expect(failure).toContainText("expands by its comp submodels to 222,268 elements");
  await expect(failure).toContainText("more than the 10,000 elements");
  // the elements of the report are all there, the tables are one click away
  await page.getByTestId("view-tables").click();
  await expect(page.locator('tbody tr[data-pk$="Submodel:s0"]')).toBeVisible();
});
