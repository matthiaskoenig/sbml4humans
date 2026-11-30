import { describe, expect, it } from "vitest";
import { elementFormulas, equationsFor } from "@/report/element-equations";
import { ReportIndex } from "@/report/index";
import { loadReport } from "./fixtures";

const report = loadReport("repressilator");
const index = new ReportIndex(report);
describe("formulas defining an element", () => {
  it("resolves state derivatives, reaction rates and a rule's actual target", () => {
    expect(equationsFor(index, "BIOMD0000000012/Species:PX")[0]?.section).toBe("odes");
    const reaction = index.mainModel!.listOfReactions![0]!;
    expect(equationsFor(index, reaction.kineticLaw!.pk)[0]?.equation.variable).toBe(reaction.pk);
    const rule = index.mainModel!.listOfRules![0]!;
    const target = index.references(rule.pk).find((edge) => edge.kind === "variable")!.target;
    expect(equationsFor(index, rule.pk)[0]?.equation.variable).toBe(target);
    expect(elementFormulas(index, target)[0]?.latex).toContain("htmlData");
    expect(elementFormulas(index, rule.pk)[0]?.math).toEqual(rule.math);
  });
  it("retains authored kinetic laws and assignment rules without a generated ODE system", () => {
    const fallback = new ReportIndex({ ...report, odeSystem: null, odeError: "unsupported" });
    const reaction = fallback.mainModel!.listOfReactions![0]!;
    expect(elementFormulas(fallback, reaction.pk)[0]?.math).toEqual(reaction.kineticLaw!.math);
    const rule = fallback.mainModel!.listOfRules![0]!;
    const target = fallback.references(rule.pk).find((edge) => edge.kind === "variable")!.target;
    expect(elementFormulas(fallback, target)[0]?.source).toBe(rule.pk);
    expect(elementFormulas(fallback, rule.pk)[0]?.math).toBeDefined();
  });
  it("does not assign defining equations to a constant used only on a right-hand side", () => {
    const parameter = index.mainModel!.listOfParameters!.find((value) => value.id === "n")!;
    expect(elementFormulas(index, parameter.pk)).toEqual([]);
  });
});
