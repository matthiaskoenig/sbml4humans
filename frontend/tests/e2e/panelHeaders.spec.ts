import { expect, test } from "./test";

test.use({
  launchOptions: {
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  },
});
const EXAMPLE = "/examples/BIOMD0000000012";
const PX = "BIOMD0000000012/Species:PX";

test("keeps Details open without attribute, validation, Links or section-navigation chrome", async ({
  page,
}) => {
  await page.goto("/examples/validation%20(validation.xml)?pk=validation%2FParameter%3Ak1");
  await expect(page.getByTestId("inspector-id")).toHaveText("k1");
  await expect(page.getByTestId("inspector-validation")).toBeVisible();
  await expect(
    page.getByTestId("inspector-validation").getByTestId("validation-issue"),
  ).toHaveCount(3);
  const inspector = page.getByTestId("inspector");
  await expect(inspector.getByTestId("inspector-toggle-validation")).toHaveCount(0);
  await expect(inspector.getByTestId("inspector-toggle-attributes")).toHaveCount(0);
  await expect(inspector.getByTestId("links-column")).toHaveCount(0);
  await expect(page.getByTestId("inspector-section-select")).toHaveCount(0);
  await expect(inspector.getByTestId("attributes-column")).toBeVisible();
  const validation = (await inspector.getByTestId("inspector-validation").boundingBox())!;
  const attributes = (await inspector.getByTestId("attributes-column").boundingBox())!;
  expect(attributes.y + attributes.height).toBeLessThanOrEqual(validation.y);
  const blocks = inspector.locator(
    '[data-testid="inspector-section-attributes"], [data-testid="inspector-section-annotations"], [data-testid="inspector-section-validation"]',
  );
  const order = await blocks.evaluateAll((elements) =>
    elements.map((element) => element.getAttribute("data-testid")),
  );
  expect(order[0]).toBe("inspector-section-attributes");
  expect(order.at(-1)).toBe("inspector-section-validation");
});

test("shows the source id and name in Details without duplicating the equations panel", async ({
  page,
}) => {
  await page.goto(`${EXAMPLE}?pk=${encodeURIComponent(PX)}`);
  await expect(page.getByTestId("inspector-id")).toHaveText("PX");
  const attributes = page.getByTestId("attributes-column");
  const field = (name: string) =>
    attributes
      .getByTestId("attribute-row")
      .filter({ has: page.locator("dt", { hasText: new RegExp(`^${name}$`) }) })
      .locator("dd");
  await expect(field("id")).toHaveText("PX");
  await expect(field("name")).toHaveText("LacI protein");
  const meta = field("metaid").locator("span").first();
  await expect(meta).toHaveText("PX");
  const nameFont = await field("name")
    .locator("span")
    .first()
    .evaluate((element) => element.ownerDocument.defaultView!.getComputedStyle(element).fontFamily);
  await expect(meta).toHaveCSS("font-family", nameFont);
  await expect(page.getByTestId("inspector-section-equations")).toHaveCount(0);
  await expect(page.getByTestId("inspector-section-select")).toHaveCount(0);
  await expect(
    page
      .getByTestId("workspace-panel-equations")
      .getByTestId("equations-odeSystem")
      .locator(`[data-equation-of="${PX}"]`),
  ).toBeVisible();
  await expect(page.getByTestId("inspector-toggle-annotations")).toHaveCount(0);
  await expect(page.getByTestId("annotations-column")).toBeVisible();
});

test("shares the graph background and distinguishes panel headers from subsections in both themes", async ({
  page,
}) => {
  await page.goto(EXAMPLE);
  await expect(page.getByTestId("report-overview")).toBeVisible();
  const graph = page.getByTestId("network-canvas");
  await expect(page.getByTestId("network-status")).toHaveCount(0);
  await expect(page.getByTestId("network-kind").locator("option:checked")).toHaveText(
    "Species-Reactions",
  );
  for (const theme of ["dark", "light"] as const) {
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(graph).toHaveCSS(
      "background-color",
      theme === "dark" ? "rgb(23, 33, 43)" : "rgb(255, 255, 255)",
    );
    const surface = await graph.evaluate(
      (element) => element.ownerDocument.defaultView!.getComputedStyle(element).backgroundColor,
    );
    const headers: string[] = [];
    for (const name of ["network", "tables", "equations", "details"]) {
      const panel = page.getByTestId(`workspace-panel-${name}`);
      await expect(panel.locator(":scope > .workspace-panel-body")).toHaveCSS(
        "background-color",
        surface,
      );
      const header = await panel
        .locator(":scope > header")
        .evaluate(
          (element) => element.ownerDocument.defaultView!.getComputedStyle(element).backgroundColor,
        );
      expect(header).not.toBe(surface);
      headers.push(header);
    }
    expect(new Set(headers).size).toBe(1);
    const subsections = page.locator(".workspace-section-header");
    const subsectionColors = await subsections.evaluateAll((elements) =>
      elements.map(
        (element) => element.ownerDocument.defaultView!.getComputedStyle(element).backgroundColor,
      ),
    );
    expect(subsectionColors.length).toBeGreaterThanOrEqual(6);
    expect(new Set(subsectionColors).size).toBe(1);
    expect(subsectionColors[0]).not.toBe(headers[0]);
    expect(subsectionColors[0]).not.toBe(surface);
    await expect(page.getByTestId("workspace-tables").locator("thead")).toHaveCSS(
      "background-color",
      subsectionColors[0]!,
    );
    await expect(page.getByTestId("workspace-tables").locator("thead th").first()).toHaveCSS(
      "background-color",
      subsectionColors[0]!,
    );
    await expect(
      page.getByTestId("workspace-panel-equations").locator(":scope > header h2"),
    ).toHaveCSS("font-weight", "700");
    await expect(page.getByTestId("equations-odeSystem").locator("h3")).toHaveCSS(
      "font-weight",
      "500",
    );
    await expect(page.getByTestId("inspector-toggle-overview-model")).toHaveCSS(
      "font-weight",
      "500",
    );
    await expect(
      page.getByTestId("workspace-tables").locator('tr[data-pk$="Species:PY"]'),
    ).toHaveCSS("background-color", surface);
    if (theme === "dark") await page.getByTestId("theme-toggle").click();
  }
  await page.getByTestId("equations-mode").selectOption("code");
  await page.getByTestId("equations-format").selectOption("python");
  await expect(page.getByTestId("equations-code-text")).toHaveCSS(
    "background-color",
    "rgb(255, 255, 255)",
  );
  await page.getByTestId("theme-toggle").click();
  await expect(page.getByTestId("equations-code-text")).toHaveCSS(
    "background-color",
    "rgb(23, 33, 43)",
  );
});

test("autofocuses Examples and network search without stealing focus during exploration", async ({
  page,
}) => {
  await page.goto("/examples");
  await expect(page.getByTestId("examples-filter")).toBeFocused();
  await page.keyboard.type("repressilator");
  await expect(page.getByTestId("examples-filter")).toHaveValue("repressilator");
  await page.goto(EXAMPLE);
  const search = page.getByTestId("search-input");
  await expect(search).toBeFocused();
  await expect(page.getByTestId("network-status")).toHaveCount(0);
  await page.getByTestId("workspace-table-type").focus();
  await page.getByTestId("workspace-table-type").selectOption("Reaction");
  await expect(page.getByTestId("workspace-table-type")).toBeFocused();
  const graph = page.getByTestId("network-canvas");
  await graph.click({ position: { x: 15, y: 15 } });
  await expect(graph).toBeFocused();
  await page.keyboard.press("f");
  await expect(search).toHaveValue("");
  await page.goto(`${EXAMPLE}?view=network`);
  await expect(page.getByTestId("search-input")).toBeFocused();
});

test("omits participant lists and kinetic laws from reaction Details", async ({ page }) => {
  await page.goto(`${EXAMPLE}?pk=${encodeURIComponent("BIOMD0000000012/Reaction:Reaction1")}`);
  await expect(page.getByTestId("inspector-id")).toHaveText("Reaction1");
  const attributes = page.getByTestId("attributes-column");
  await expect(
    attributes.getByTestId("attribute-row").filter({ hasText: "listOfReactants" }),
  ).toHaveCount(0);
  await expect(
    attributes.getByTestId("attribute-row").filter({ hasText: "listOfProducts" }),
  ).toHaveCount(0);
  await expect(
    attributes.getByTestId("attribute-row").filter({ hasText: "listOfModifiers" }),
  ).toHaveCount(0);
  await expect(
    attributes.getByTestId("attribute-row").filter({ hasText: "kineticLaw" }),
  ).toHaveCount(0);
  await expect(
    attributes
      .getByTestId("attribute-row")
      .filter({ has: page.locator("dt", { hasText: /^equation$/ }) }),
  ).toBeVisible();
  await expect(page.getByTestId("inspector-section-equations")).toHaveCount(0);
  await expect(page.getByTestId("workspace-panel-equations")).toBeVisible();
  const fields = await attributes.locator("dt").allTextContents();
  expect(fields.indexOf("equation")).toBeLessThan(fields.indexOf("reversible"));
  await expect(page.getByTestId("inspector-toggle-links")).toHaveCount(0);
  await expect(page.getByTestId("links-column")).toHaveCount(0);
});
