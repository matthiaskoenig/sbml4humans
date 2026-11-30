import { expect, test } from "./test";

import { openExample } from "./helpers";

// Walk large public examples separately to avoid contention with the regular browser suite.
// Admission, parsing and validation limits still apply to every example.
test("every example renders its sections", { tag: "@slow" }, async ({ page, request }) => {
  const response = await request.get("/data/examples.json");
  const { examples } = (await response.json()) as { examples: { id: string }[] };
  test.setTimeout(examples.length * 15_000);
  for (const example of examples) {
    await openExample(page, example.id, 120_000);
    await expect(page.getByTestId("type-bar")).toBeVisible();
    const sections = await page.locator("[data-testid^=section-]").count();
    // a model without any element renders the empty state instead of the sections
    if (sections === 0) await expect(page.getByTestId("no-matches"), example.id).toBeVisible();
    await expect(page.getByTestId("error-state"), example.id).toHaveCount(0);
  }
});
