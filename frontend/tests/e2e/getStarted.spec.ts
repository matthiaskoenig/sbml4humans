import { expect, test } from "@playwright/test";

test("starts with the Repressilator, then offers the wider examples catalog", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Get started", exact: true })).toBeVisible();
  const explore = page.getByRole("link", { name: "Explore the Repressilator", exact: true });
  await expect(explore).toHaveAttribute("href", "/examples/BIOMD0000000012");
  await expect(page.getByRole("link", { name: "Browse examples", exact: true })).toHaveAttribute(
    "href",
    "/examples",
  );
  await explore.click();
  await expect(page.getByTestId("explorer-workspace")).toBeVisible();
  await expect(page.getByTestId("network-counts")).toHaveText("18 objects · 18 links");
  await page.goto("/");
  await page.getByRole("link", { name: "Browse examples", exact: true }).click();
  await expect(page.getByTestId("examples-filter")).toBeFocused();
});
