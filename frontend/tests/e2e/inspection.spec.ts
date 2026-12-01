import { expect, test } from "./test";

test("inspects a math symbol by hover and keyboard, then follows its real dependencies", async ({
  page,
}) => {
  await page.goto("/examples/BIOMD0000000012?view=equations");
  const odes = page.getByTestId("equations-odeSystem");
  const lhs = odes.locator('[data-equation-of$="/Species:PX"]').getByTestId("equation-lhs");
  const symbol = lhs.getByRole("button", { name: "Select PX", exact: true });
  const card = page.getByTestId("equation-symbol-inspector");

  await symbol.hover();
  await expect(card).toBeVisible();
  await expect(card.getByText("Source ID")).toBeVisible();
  await expect(card.getByText("Initial amount")).toBeVisible();
  await expect(card.getByRole("list", { name: "Defining equations" })).toContainText("reactions");
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();

  await symbol.focus();
  await expect(card).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(card.getByRole("button", { name: "Open PX in Details", exact: true })).toBeFocused();
  await card.getByRole("button", { name: "Trace dependencies" }).click();
  const path = card.getByTestId("equation-symbol-path");
  await path.getByRole("button", { name: "Reaction4", exact: true }).click();
  await expect(path.getByLabel("Dependency path")).toContainText("PX");
  await expect(
    card.getByRole("button", { name: "Open Reaction4 in Details", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
  await expect(symbol).toBeFocused();
  await page.keyboard.press("Enter");
  await expect
    .poll(() =>
      new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("pk"),
    )
    .toBe("BIOMD0000000012/Species:PX");
});

test("keeps the equation symbol inspector beside its symbol when panel zoom changes", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem("sbml4humans.panel-zoom.equations", "200"));
  await page.goto("/examples/BIOMD0000000012");
  const zoom = page.getByTestId("workspace-zoom-equations");
  await expect(zoom).toHaveAccessibleName("Equations zoom, 200%");
  const symbol = page
    .getByTestId("workspace-panel-equations")
    .getByTestId("equations-odeSystem")
    .locator('[data-equation-of$="/Species:PX"]')
    .getByTestId("equation-lhs")
    .getByRole("button", { name: "Select PX", exact: true });
  await symbol.focus();
  const card = page.getByTestId("equation-symbol-inspector");
  await expect(card).toBeVisible();

  async function expectAligned(): Promise<void> {
    await expect
      .poll(() =>
        symbol.evaluate((target) => {
          const popup = document.getElementById(target.getAttribute("aria-controls") ?? "");
          if (!popup) return false;
          const anchor = target.getBoundingClientRect();
          const rect = popup.getBoundingClientRect();
          const expectedLeft = Math.max(5, Math.min(anchor.left, innerWidth - rect.width - 5));
          const expectedTop =
            anchor.bottom + rect.height + 10 <= innerHeight
              ? anchor.bottom + 5
              : Math.max(5, anchor.top - rect.height - 5);
          return (
            Math.abs(rect.left - expectedLeft) < 1 &&
            Math.abs(rect.top - expectedTop) < 1 &&
            rect.right <= innerWidth &&
            rect.bottom <= innerHeight
          );
        }),
      )
      .toBe(true);
  }

  await expectAligned();
  await page.keyboard.press("Control+-");
  await expect(zoom).toHaveAccessibleName("Equations zoom, 190%");
  await expectAligned();
});

test("shows validation evidence and opens the exact associated formula and XML", async ({
  page,
}) => {
  const id = encodeURIComponent("validation (validation.xml)");
  await page.goto(`/examples/${id}?pk=validation%2FReaction%3AR1`);
  const findings = page.getByTestId("inspector-validation");
  const issue = findings.getByTestId("validation-issue").filter({ hasText: "99505" }).first();
  await expect(issue).toContainText("Missing unit declarations");
  await issue.locator("summary").click();
  await expect(issue).toContainText("Reported at line 36, column 8");
  await expect(issue).toContainText("can prevent checking dimensional consistency");
  await expect(issue.getByTestId("validation-issue-element")).toContainText("kineticLaw");

  await issue.getByTestId("validation-view-equation").click();
  const equation = page
    .getByTestId("equations-reactionRates")
    .locator('[data-equation-of="validation/Reaction:R1"]');
  await expect(equation).toHaveClass(/\bbg-selected\b/);
  await expect(equation).toBeInViewport();

  const rates = page.getByTestId("equations-reactionRates");
  const collapse = rates.getByRole("button", { name: /^reaction rates$/i });
  await collapse.click();
  await expect(equation).toBeHidden();
  await issue.getByTestId("validation-view-equation").click();
  await expect(equation).toBeInViewport();

  await issue.getByTestId("validation-view-source").click();
  const xml = page.getByTestId("xml-view");
  await expect(xml.getByTestId("xml-code")).toContainText("<kineticLaw");
  await expect
    .poll(() =>
      new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("pk"),
    )
    .toBe("validation/KineticLaw:R1.kineticLaw");
});

test.describe("phone inspection", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("opens the formula from validation and returns to object details from the same symbol", async ({
    page,
  }) => {
    const id = encodeURIComponent("validation (validation.xml)");
    await page.goto(`/examples/${id}?pk=validation%2FReaction%3AR1`);
    const inspector = page.getByTestId("inspector");
    const issue = inspector.getByTestId("validation-issue").filter({ hasText: "99505" }).first();
    await issue.getByTestId("validation-view-equation").tap();
    await expect(page.getByTestId("equation-return-details")).toBeVisible();
    await expect(inspector).toHaveCount(0);
    const lhs = page
      .getByTestId("equations-reactionRates")
      .locator('[data-equation-of="validation/Reaction:R1"]')
      .getByTestId("equation-lhs");
    await expect(lhs).toBeInViewport();
    await lhs.getByRole("button", { name: "Select R1", exact: true }).tap();
    await expect(inspector.getByTestId("inspector-id")).toHaveText("R1");
    await expect(page.getByTestId("equation-return-details")).toHaveCount(0);
  });
});
