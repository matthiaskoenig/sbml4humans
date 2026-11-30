import { expect, test } from "./test";
import { expectReport } from "./helpers";

test("shared URLs cannot send requests to local addresses", async ({ page }) => {
  let requests = 0;
  await page.route("https://127.0.0.1:9999/**", (route) => {
    requests++;
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto("/report?url=" + encodeURIComponent("https://127.0.0.1:9999/model.xml"));
  await expect(page.getByTestId("error-message")).toContainText("public HTTPS");
  expect(requests).toBe(0);
});

test("provider IRIs cannot become executable annotation links", async ({ page }) => {
  await page.route("https://www.ebi.ac.uk/ols4/api/ontologies/sbo/terms?*", (route) => {
    const id = new URL(route.request().url()).searchParams.get("obo_id");
    return route.fulfill({
      json: {
        _embedded: {
          terms: [
            {
              obo_id: id,
              iri: "javascript:alert(1)",
              label: "Provider term",
              description: [],
              synonyms: [],
            },
          ],
        },
      },
    });
  });
  await page.goto(
    "/examples/BIOMD0000000012?view=tables&pk=" + encodeURIComponent("BIOMD0000000012/Species:PX"),
  );
  await expectReport(page);
  await expect(
    page.getByTestId("annotation-card").filter({ hasText: "SBO:0000252" }),
  ).toContainText("Provider term");
  await expect(page.locator('a[href^="javascript:"]')).toHaveCount(0);
});
