import { expect, test } from "@playwright/test";

const ROOT = "BIOMD0000000012";
const PX = `${ROOT}/Species:PX`;
const PY = `${ROOT}/Species:PY`;

test("shares prominent selection fills and accents across graph, table and formulas in both themes", async ({
  page,
}) => {
  await page.goto(`/examples/${ROOT}?pk=${encodeURIComponent(PX)}`);
  const graph = page.getByTestId("network-canvas");
  await expect(graph.locator("canvas").first()).toBeVisible();
  await expect(page.getByTestId("network-status")).toHaveCount(0);
  const table = page.getByTestId("workspace-tables");
  const row = (pk: string) => table.locator(`tr[data-pk="${pk}"]`);
  const equation = (pk: string) =>
    page.getByTestId("equations-odeSystem").locator(`[data-equation-of="${pk}"]`);
  const badge = (pk: string) => graph.locator(`[data-selection-label="${pk}"]`);
  const halo = (pk: string) => graph.locator(`[data-selection-node="${pk}"]`);
  for (const theme of ["dark", "light"]) {
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const accent = await page.locator("html").evaluate((element) => {
      const hex = element.ownerDocument
        .defaultView!.getComputedStyle(element)
        .getPropertyValue("--selection-accent")
        .trim();
      return `rgb(${[1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16)).join(", ")})`;
    });
    const fill = await row(PX).evaluate(
      (element) => element.ownerDocument.defaultView!.getComputedStyle(element).backgroundColor,
    );
    await expect(equation(PX)).toHaveCSS("background-color", fill);
    await expect(equation(PX)).toHaveCSS("box-shadow", new RegExp(accent.replace(/[()]/g, "\\$&")));
    await expect(row(PX).locator("td").first()).toHaveCSS(
      "box-shadow",
      new RegExp(accent.replace(/[()]/g, "\\$&")),
    );
    await expect(equation(PX).locator(`.katex-html [data-pk="${PX}"]`).first()).toHaveCSS(
      "box-shadow",
      new RegExp(accent.replace(/[()]/g, "\\$&")),
    );
    await expect(badge(PX)).toHaveCSS("fill", fill);
    await expect(badge(PX)).toHaveCSS("stroke", accent);
    await expect(halo(PX)).toHaveCSS("stroke", accent);
    await expect(halo(PX)).toHaveCSS("stroke-width", "2.5px");
    if (theme === "dark") await page.getByTestId("theme-toggle").click();
  }
  await row(PY).click();
  await expect(page.getByTestId("inspector-id")).toHaveText("PY");
  await expect(row(PY)).toHaveClass(/selection-row/);
  await expect(equation(PY)).toHaveClass(/selection-row/);
  await expect(row(PX)).not.toHaveClass(/selection-row/);
  await expect(badge(PY)).toBeVisible();
  await expect(halo(PX)).toHaveCount(0);
  await equation(PX).locator(`.katex-html [data-pk="${PX}"]`).first().click();
  await expect(row(PX)).toHaveAttribute("aria-selected", "true");
  await expect(badge(PX)).toBeVisible();
  await page.getByTestId("equations-mode").selectOption("code");
  await page.getByTestId("equations-format").selectOption("python");
  const codeSymbol = page.locator(`.equation-code-source [data-pk="${PX}"]`).first();
  await expect(codeSymbol).toBeVisible();
  await expect(codeSymbol).not.toHaveCSS("box-shadow", "none");
  await page.getByTestId("workspace-clear").click();
  await expect(graph.locator("[data-selection-label], [data-selection-node]")).toHaveCount(0);
  await expect(table.locator("tr.selection-row")).toHaveCount(0);
});
