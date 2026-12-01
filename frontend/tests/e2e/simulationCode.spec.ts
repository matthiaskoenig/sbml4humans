import { readFileSync } from "node:fs";
import { paste } from "./helpers";
import { expect, test } from "./test";

const model = `<sbml xmlns="http://www.sbml.org/sbml/level3/version2/core" level="3" version="2">
  <model id="m">
    <listOfCompartments><compartment id="V" size="2" constant="true"/></listOfCompartments>
    <listOfSpecies>
      <species id="S" compartment="V" initialAmount="10" hasOnlySubstanceUnits="false" boundaryCondition="false" constant="false"/>
    </listOfSpecies>
    <listOfParameters>
      <parameter id="k" value="0.2" constant="true"/>
      <parameter id="a" constant="false"/>
    </listOfParameters>
    <listOfRules>
      <assignmentRule variable="a"><math xmlns="http://www.w3.org/1998/Math/MathML"><apply><times/><ci>k</ci><ci>S</ci></apply></math></assignmentRule>
    </listOfRules>
    <listOfReactions>
      <reaction id="R" reversible="false">
        <listOfReactants><speciesReference species="S" stoichiometry="1" constant="true"/></listOfReactants>
        <kineticLaw><math xmlns="http://www.w3.org/1998/Math/MathML"><ci>a</ci></math></kineticLaw>
      </reaction>
    </listOfReactions>
  </model>
</sbml>`;

test("code shows current bound values while initialization and exports retain their own values", async ({
  page,
}) => {
  await paste(page, model);
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 1", { timeout: 60_000 });
  await page.getByTestId("equations-mode").selectOption("code");
  await page.getByTestId("equations-format").selectOption("python");
  const source = page.getByTestId("equations-code-text");
  const lines = source.getByTestId("equation-code-line");
  const text = () => source.locator(".equation-code-content").allTextContents();
  await expect(source).toContainText("def f_dxdt(");
  const original = (await text()).join("\n");

  const initial = lines.filter({ hasText: /^\s*S = .*10/ }).first();
  const current = lines.filter({ hasText: /^\s*S = x\[0\]/ }).first();
  const value = (type: string, id: string) =>
    page
      .locator(`[data-code-value-for="m/${type}:${id}"]`)
      .and(page.getByTestId("equation-live-value"));
  const initialSpecies = initial.getByTestId("equation-live-value").and(value("Species", "S"));
  const currentSpecies = current.getByTestId("equation-live-value").and(value("Species", "S"));
  await expect(initialSpecies).toHaveAttribute("title", "S(0) = 5 (initialized at t = 0)");
  await expect(currentSpecies).toContainText("5.00");

  await page.getByTestId("workspace-table-type").selectOption("Parameter");
  const k = page.locator('tr[data-pk="m/Parameter:k"]').getByTestId("simulation-input");
  await k.fill("0.4");
  await k.press("Tab");
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 2", { timeout: 60_000 });
  const assignment = lines.filter({ hasText: /^\s*a = k \* S/ }).last();
  const a = assignment.getByTestId("equation-live-value").and(value("Parameter", "a"));
  const fixedK = assignment.getByTestId("equation-live-value").and(value("Parameter", "k"));
  await expect(fixedK).toHaveAttribute("title", "k = 0.4 (fixed for this experiment)");
  const derivative = lines.filter({ hasText: /^\s*dx\[0\]/ });
  await expect(derivative.locator('[data-pk="m/Species:S"]')).toHaveCount(1);
  await expect(
    derivative.getByTestId("equation-live-value").and(value("Species", "S")),
  ).toHaveCount(0);
  await expect(a).toContainText("2.00");
  await page.getByTestId("simulation-time-slider").press("End");
  await expect(currentSpecies).toContainText((5 * Math.exp(-2)).toFixed(2));
  await expect(currentSpecies).toHaveAttribute("title", /^S = 0\.676676\d+ at t = 10$/);
  await expect(initialSpecies).toContainText("5.00");
  await expect(a).toContainText((2 * Math.exp(-2)).toFixed(2));

  expect((await text()).join("\n")).toBe(original);
  const downloading = page.waitForEvent("download");
  await page.getByTestId("equations-code-download").click();
  const download = await downloading;
  expect(readFileSync((await download.path())!, "utf8")).toBe(original);
});
