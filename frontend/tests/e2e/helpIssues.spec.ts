import type { Locator } from "@playwright/test";
import { expect, test } from "./test";
import { openExample, query } from "./helpers";

const ID = "BIOMD0000000012";

/** Click the right-most pixel of the sort arrow of a header, where the enlarged target of the
 * help beside it reaches closest. The place is named inside the icon, so that the click follows
 * the header instead of a page coordinate measured before: the simulation columns arrive once
 * the model compiles and move every later header to the right. */
async function clickArrowEdge(header: Locator): Promise<void> {
  const arrow = header.getByTestId("sort-button").locator("svg");
  const box = await arrow.boundingBox();
  expect(box).not.toBeNull();
  await arrow.click({ position: { x: box!.width - 1, y: box!.height / 2 } });
}

test("species ID help states its required identifier", async ({ page }) => {
  await openExample(page, ID);
  const header = page.getByTestId("table-Species").locator('thead th[aria-label="id"]');
  await header.hover();
  await header.getByTestId("help-button").click();
  await expect(page.getByTestId("help-required-badge")).toHaveText("required");
  await expect.poll(() => query(page, "help")).toBe("types/Species/id");
});

test("foreign valid JSON falls back safely and can be retried", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let requests = 0;
  await page.route(/glossary-details.*\.json/, (route) => {
    requests++;
    return requests === 1 ? route.fulfill({ json: { foreign: true } }) : route.continue();
  });
  await openExample(page, ID);
  const header = page.getByTestId("table-Species").locator('thead th[aria-label="compartment"]');
  await header.hover();
  await header.getByTestId("help-button").click();
  await expect(page.getByTestId("help-fallback")).toBeVisible();
  await expect(page.getByTestId("help-title")).toHaveText("compartment");
  await page.getByTestId("help-close").click();
  await header.getByTestId("help-button").click();
  await expect(page.getByTestId("help-overview")).toBeVisible();
  expect(requests).toBe(2);
  expect(errors).toEqual([]);
});

test("the full sort arrow remains a sort target beside header help", async ({ page }) => {
  await openExample(page, ID);
  const table = page.getByTestId("table-Species");
  await expect(table.getByTestId("simulation-input")).toHaveCount(6);
  const header = table.locator('thead th[aria-label="compartment"]');
  await header.hover();
  await clickArrowEdge(header);
  await expect(header).toHaveAttribute("aria-sort", "ascending");
  await expect.poll(() => query(page, "help")).toBeNull();
});

test("header help preserves every column width and the table scroll width", async ({ page }) => {
  await openExample(page, ID);
  const table = page.getByTestId("table-Species");
  const measure = () =>
    table.evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      width: element.getBoundingClientRect().width,
      columns: [...element.querySelectorAll("thead th")].map(
        (cell) => cell.getBoundingClientRect().width,
      ),
    }));
  await expect(table.getByTestId("simulation-input")).toHaveCount(6);
  const shown = await measure();
  await page.addStyleTag({
    content:
      '[data-testid="table-Species"] [data-testid="help-button"] { display: none !important; }',
  });
  expect(await measure()).toEqual(shown);
});

test("a deployment load error offers an explicit reload and preserves the current report", async ({
  page,
}) => {
  await openExample(page, ID);
  await page.getByTestId("table-Species").locator("tbody tr[data-pk]").first().click();
  const selected = query(page, "pk");
  await page.evaluate(() => window.dispatchEvent(new Event("vite:preloadError")));
  await expect(page.getByTestId("application-files-failed")).toBeVisible();
  await expect(page.getByTestId("application-reload")).toBeVisible();
  await expect(page.getByTestId("report-page")).toBeVisible();
  await expect.poll(() => query(page, "pk")).toBe(selected);
});

test("a missing Markdown chunk keeps the explanation readable without leaking its error attribute", async ({
  page,
}) => {
  await page.route(/\/HelpMarkdown-[^/]+\.js/, (route) =>
    route.fulfill({ status: 503, body: "Temporarily unavailable" }),
  );
  await openExample(page, ID);
  const header = page.getByTestId("table-Species").locator('thead th[aria-label="compartment"]');
  await header.hover();
  await header.getByTestId("help-button").click();
  await expect(page.getByTestId("help-description-text")).toContainText("compartment");
  await expect(page.getByTestId("help-markdown-fallback")).toContainText("Reload");
  await expect(page.getByTestId("help-description-text")).not.toHaveAttribute("error");
  await expect(page.getByTestId("application-files-failed")).toBeVisible();
});

test("compact dashboard headers keep sorting separate from help", async ({ page }) => {
  await page.goto(`/examples/${ID}`);
  const table = page.getByTestId("table-Species");
  await expect(table.getByTestId("simulation-input")).toHaveCount(6);
  const header = table.locator('thead th[aria-label="compartment"]');
  await header.hover();
  await clickArrowEdge(header);
  await expect(header).toHaveAttribute("aria-sort", "ascending");
  await expect.poll(() => query(page, "help")).toBeNull();
  await header.getByTestId("help-button").click();
  await expect(page.getByTestId("help-title")).toHaveText("compartment");
});

test("required-ID help remains usable on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openExample(page, ID);
  await page
    .getByTestId("table-Species")
    .locator("tbody tr[data-pk]")
    .first()
    .locator("td")
    .first()
    .click();
  await expect(page.getByTestId("inspector-type")).toHaveText("Species");
  await page
    .getByTestId("inspector")
    .getByTestId("attribute-row")
    .filter({ has: page.locator("dt", { hasText: /^id$/ }) })
    .getByTestId("help-label")
    .click();
  await expect(page.getByTestId("help-dialog")).toBeVisible();
  await expect(page.getByTestId("help-required-badge")).toHaveText("required");
  await expect.poll(() => query(page, "help")).toBe("types/Species/id");
  await expect(page.getByTestId("help-package")).toHaveText("SBML Core");
  const size = await page
    .getByTestId("help-dialog")
    .evaluate((element) => ({ width: element.scrollWidth, visible: element.clientWidth }));
  expect(size.width).toBeLessThanOrEqual(size.visible);
  await page.screenshot({ path: test.info().outputPath("required-id-phone.png") });
});
