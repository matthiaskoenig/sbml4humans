import { expect, test } from "./test";

test("revealing a filtered-out equation pauses the filter explicitly and can restore it", async ({
  page,
}) => {
  const query = "no-such-model-content";
  const url = new URL("http://placeholder/examples/validation%20(validation.xml)");
  url.searchParams.set("pk", "validation/Reaction:R1");
  url.searchParams.set("q", query);
  url.searchParams.set("filter", "1");
  await page.goto(url.pathname + url.search);
  const issue = page
    .getByTestId("inspector-validation")
    .getByTestId("validation-issue")
    .filter({ hasText: "99505" })
    .first();
  await expect(issue).toBeVisible();
  await expect(page.getByTestId("equations-no-filter-results")).toBeVisible();
  await issue.getByTestId("validation-view-equation").click();
  const notice = page.getByTestId("inspection-filter-paused");
  await expect(notice).toBeVisible();
  expect(
    new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("q"),
  ).toBe(query);
  expect(
    new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("filter"),
  ).toBeNull();
  const row = page
    .getByTestId("equations-reactionRates")
    .locator('[data-equation-of="validation/Reaction:R1"]');
  await expect(row).toBeInViewport();
  await notice.getByRole("button", { name: "Reapply filter" }).click();
  await expect(notice).toHaveCount(0);
  await expect(page.getByTestId("equations-no-filter-results")).toBeVisible();
  expect(
    new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("filter"),
  ).toBe("1");
  expect(
    new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("q"),
  ).toBe(query);
});
