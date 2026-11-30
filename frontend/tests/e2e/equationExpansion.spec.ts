import { expect, test, type Locator, type Page } from "./test";

type Definition = readonly [id: string, expression: string];

function sbml(definitions: Definition[]): string {
  const parameters = definitions.map(([id]) => `<parameter id="${id}" constant="false"/>`);
  const assignments = definitions.map(
    ([id, expression]) =>
      `<assignmentRule variable="${id}"><math xmlns="http://www.w3.org/1998/Math/MathML">${expression}</math></assignmentRule>`,
  );
  return `<sbml xmlns="http://www.sbml.org/sbml/level3/version2/core" level="3" version="2">
    <model id="m">
      <listOfCompartments><compartment id="V" size="1" constant="false"/></listOfCompartments>
      <listOfSpecies>
        <species id="S" compartment="V" initialConcentration="1" hasOnlySubstanceUnits="false" boundaryCondition="false" constant="false"/>
      </listOfSpecies>
      <listOfParameters><parameter id="k" value="1" constant="true"/>${parameters.join("")}</listOfParameters>
      <listOfRules>
        ${assignments.join("")}
        <rateRule variable="V"><math xmlns="http://www.w3.org/1998/Math/MathML"><ci>k</ci></math></rateRule>
      </listOfRules>
      <listOfReactions>
        <reaction id="R" reversible="false">
          <listOfReactants><speciesReference species="S" stoichiometry="1" constant="true"/></listOfReactants>
          <kineticLaw><math xmlns="http://www.w3.org/1998/Math/MathML"><apply><times/><ci>a</ci><ci>V</ci></apply></math></kineticLaw>
        </reaction>
      </listOfReactions>
    </model>
  </sbml>`;
}

async function paste(page: Page, text: string, maximize = true): Promise<void> {
  await page.goto("/");
  await page.getByTestId("home-tab-paste").click();
  await page.getByTestId("paste-input").fill(text);
  await page.getByTestId("paste-submit").click();
  if (maximize) await page.getByRole("button", { name: "Maximize Equations" }).click();
}

async function expansionControls(heading: Locator): Promise<Locator> {
  await heading.getByTestId("equation-options").click();
  const menu = heading.getByTestId("equation-options-popover");
  await expect(menu).toBeVisible();
  return menu;
}

function symbol(row: Locator, key: string): Locator {
  return row.locator(`.katex-html [data-pk$="/${key}"]`);
}

test("expands a native example and restores its linked compact ODEs", async ({ page }) => {
  await page.goto("/examples/BIOMD0000000012?view=equations");
  const odes = page.getByTestId("equations-odeSystem");
  const menu = await expansionControls(page.getByTestId("equations-view"));
  const toggle = menu.getByRole("checkbox", { name: "Expand reaction rates" });
  const links = odes.getByTestId("equation-rhs").locator('.katex-html [data-pk*="/Reaction:"]');
  await expect(toggle).not.toBeChecked();
  await expect(links.first()).toBeVisible();
  await toggle.check();
  await expect(links).toHaveCount(0);
  await toggle.uncheck();
  await expect(links.first()).toBeVisible();
  await expect(menu.getByRole("checkbox", { name: "Expand assignment rules" })).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
});

test("composes both expansions for pasted SBML and keeps leaf symbols selectable", async ({
  page,
}) => {
  await paste(
    page,
    sbml([
      ["a", "<apply><plus/><ci>b</ci><cn>2</cn></apply>"],
      ["b", "<apply><times/><ci>k</ci><ci>S</ci></apply>"],
    ]),
  );
  const odes = page.getByTestId("equations-odeSystem");
  const reactions = page.getByTestId("equations-reactionRates");
  const assignments = page.getByTestId("equations-odeAssignments");
  const heading = page.getByTestId("workspace-panel-equations").locator(":scope > header");
  const menu = await expansionControls(heading);
  const expandRates = menu.getByRole("checkbox", { name: "Expand reaction rates" });
  const expandRules = menu.getByRole("checkbox", { name: "Expand assignment rules" });
  const derivative = odes.locator('[data-equation-of="m/Species:S"]').getByTestId("equation-rhs");
  const reaction = reactions.getByTestId("equation-rhs");
  await expect(expandRates).not.toBeChecked();
  await expect(expandRules).not.toBeChecked();
  await expect(symbol(derivative, "Reaction:R")).toBeVisible();
  await expect(symbol(reaction, "Parameter:a")).toBeVisible();

  await expandRules.check();
  await expect(symbol(reaction, "Parameter:k")).toBeVisible();
  await expect(symbol(derivative, "Reaction:R")).toBeVisible();
  await expandRules.uncheck();
  await expect(symbol(reaction, "Parameter:a")).toBeVisible();

  await expandRates.check();
  await expect(symbol(derivative, "Reaction:R")).toHaveCount(0);
  await expect(symbol(derivative, "Parameter:a")).toBeVisible();
  await expandRules.check();
  await expect(symbol(derivative, "Parameter:k")).toBeVisible();
  await expect(symbol(derivative, "Parameter:a")).toHaveCount(0);
  await expect(symbol(derivative, "Parameter:b")).toHaveCount(0);
  await expect(symbol(derivative, "Compartment:V").first()).toBeVisible();
  await expect(symbol(reactions.getByTestId("equation-lhs"), "Reaction:R")).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await symbol(derivative, "Parameter:k").click();
  await expect
    .poll(() =>
      new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("pk"),
    )
    .toBe("m/Parameter:k");
  await expansionControls(heading);
  await expandRates.uncheck();
  await expect(symbol(derivative, "Reaction:R")).toBeVisible();
  await expect(expandRules).toBeChecked();
  await expect
    .poll(() =>
      new URL(new URL(page.url()).hash.slice(1), "https://static.example").searchParams.get("pk"),
    )
    .toBe("m/Parameter:k");

  await expect(assignments.getByRole("button", { name: /^assignment rules$/i })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(
    symbol(
      assignments.locator('[data-equation-of="m/Parameter:a"]').getByTestId("equation-rhs"),
      "Parameter:b",
    ),
  ).toBeVisible();
});

test("keeps expansion choices through selection with one shared equations panel", async ({
  page,
}) => {
  await paste(
    page,
    sbml([
      ["a", "<apply><plus/><ci>b</ci><cn>2</cn></apply>"],
      ["b", "<apply><times/><ci>k</ci><ci>S</ci></apply>"],
    ]),
    false,
  );
  const ode = page.getByTestId("equations-odeSystem").locator('[data-equation-of="m/Species:S"]');
  await symbol(ode.getByTestId("equation-lhs"), "Species:S").click();
  await expect(page.getByTestId("inspector-id")).toHaveText("S");
  await expect(page.getByTestId("inspector-section-equations")).toHaveCount(0);
  const heading = page.getByTestId("workspace-panel-equations").locator(":scope > header");
  const menu = await expansionControls(heading);
  const expandRates = menu.getByRole("checkbox", { name: "Expand reaction rates" });
  const expandRules = menu.getByRole("checkbox", { name: "Expand assignment rules" });
  const rhs = ode.getByTestId("equation-rhs");
  await expandRates.check();
  await expect(symbol(rhs, "Parameter:a")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  const reactions = page.getByTestId("equations-reactionRates");
  await symbol(reactions.getByTestId("equation-lhs"), "Reaction:R").click();
  await expect(page.getByTestId("inspector-id")).toHaveText("R");
  await expansionControls(heading);
  await expect(expandRates).toBeChecked();
  await expandRules.check();
  await expect(symbol(rhs, "Parameter:k")).toBeVisible();
  await expect(symbol(reactions.getByTestId("equation-rhs"), "Parameter:k")).toBeVisible();
  await page.keyboard.press("Escape");
  await symbol(ode.getByTestId("equation-lhs"), "Species:S").click();
  await expect(page.getByTestId("inspector-id")).toHaveText("S");
  await expansionControls(heading);
  await expect(expandRules).toBeChecked();
  await expandRates.uncheck();
  await expect(symbol(rhs, "Reaction:R")).toBeVisible();
  await expect(expandRules).toBeChecked();
  await expect(page.getByTestId("inspector-section-equations")).toHaveCount(0);
});

test("reports an expansion limit and keeps the reaction formula usable", async ({ page }) => {
  const definitions: Definition[] = [["a0", "<cn>1</cn>"]];
  for (let step = 1; step <= 15; step += 1) {
    const previous = `<ci>a${step - 1}</ci>`;
    definitions.push([`a${step}`, `<apply><plus/>${previous}${previous}</apply>`]);
  }
  definitions.push(["a", "<ci>a15</ci>"]);
  await paste(page, sbml(definitions), false);
  const reactions = page.getByTestId("equations-reactionRates");
  const defaults = symbol(reactions.getByTestId("equation-rhs"), "Parameter:a");
  await symbol(reactions.getByTestId("equation-lhs"), "Reaction:R").click();
  await expect(page.getByTestId("inspector-section-equations")).toHaveCount(0);
  const menu = await expansionControls(
    page.getByTestId("workspace-panel-equations").locator(":scope > header"),
  );
  const toggle = menu.getByRole("checkbox", { name: "Expand assignment rules" });
  await expect(menu.getByRole("checkbox")).toHaveCount(2);
  await expect(defaults).toBeVisible();
  await toggle.check();
  await expect(reactions.getByRole("status")).toContainText(
    "1 equation exceeds the expansion limit",
  );
  await expect(defaults).toBeVisible();
  await toggle.uncheck();
  await expect(reactions.getByRole("status")).toHaveCount(0);
  await expect(defaults).toBeVisible();
});

test("expands and resets a single ODE independently of neighboring rows", async ({ page }) => {
  await page.goto("/examples/BIOMD0000000012?view=equations");
  const odes = page.getByTestId("equations-odeSystem");
  const px = odes.locator('[data-equation-of$="/Species:PX"]');
  const py = odes.locator('[data-equation-of$="/Species:PY"]');
  const rates = (row: Locator) =>
    row.getByTestId("equation-rhs").locator('.katex-html [data-pk*="/Reaction:"]');
  await expect(rates(px).first()).toBeVisible();
  await expect(rates(py).first()).toBeVisible();

  const openRow = async () => {
    await px.getByTestId("equation-row-options").click();
    const menu = px.getByTestId("equation-row-options-popover");
    await expect(menu).toBeVisible();
    return menu;
  };
  const rowMenu = await openRow();
  const rowRates = rowMenu.getByRole("checkbox", { name: "Expand reaction rates" });
  await rowRates.check();
  await expect(rates(px)).toHaveCount(0);
  await expect(rates(py).first()).toBeVisible();
  await rowMenu.getByTestId("equation-row-expansion-reset").click();
  await expect(rates(px).first()).toBeVisible();
  await page.keyboard.press("Escape");

  const global = await expansionControls(page.getByTestId("equations-view"));
  await global.getByRole("checkbox", { name: "Expand reaction rates" }).check();
  await expect(rates(px)).toHaveCount(0);
  await expect(rates(py)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await openRow();
  await rowRates.uncheck();
  await expect(rates(px).first()).toBeVisible();
  await expect(rates(py)).toHaveCount(0);
  await rowMenu.getByTestId("equation-row-expansion-reset").click();
  await expect(rates(px)).toHaveCount(0);
  await expect(rowRates).toBeChecked();
});
