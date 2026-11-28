import { describe, expect, it } from "vitest";

import { equationDependencies, symbolFacts } from "@/report/equation-symbols";
import { ReportIndex } from "@/report/index";
import { validationFormula, validationGuidance } from "@/report/validation-evidence";
import { loadReport, loadValidation } from "./fixtures";

describe("source-backed inspection", () => {
  it("distinguishes declaration metadata and follows linked reaction definitions", () => {
    const index = new ReportIndex(loadReport("repressilator"));
    const px = "BIOMD0000000012/Species:PX";
    expect(symbolFacts(index.get(px)!)).toEqual(
      expect.arrayContaining([
        { label: "Source ID", value: "PX" },
        { label: "Initial amount", value: "0" },
        { label: "Derived units", value: "item", latex: true },
      ]),
    );
    const dependencies = equationDependencies(index, px);
    expect(dependencies.reads.pks).toEqual([
      "BIOMD0000000012/Reaction:Reaction4",
      "BIOMD0000000012/Reaction:Reaction7",
    ]);
    expect(dependencies.readers.pks.some((pk) => index.get(pk)?.sbmlType === "KineticLaw")).toBe(
      true,
    );
    expect(equationDependencies(index, "missing").reads.pks).toEqual([]);
  });

  it("resolves original rule and rate rows through actual report links", () => {
    const index = new ReportIndex(loadReport("validation"), "./validation.xml");
    const validation = loadValidation("validation");
    const rule = validation.issues.find((issue) => issue.pk === "validation/AssignmentRule:x")!;
    const kinetic = validation.issues.find(
      (issue) => issue.pk === "validation/KineticLaw:R1.kineticLaw",
    )!;
    expect(validationFormula(index, rule.pk)).toMatchObject({
      kind: "equation",
      entry: "./validation.xml",
      pk: "validation/Parameter:x",
      field: "assignments",
      position: 0,
    });
    expect(validationFormula(index, kinetic.pk)).toMatchObject({
      pk: "validation/Reaction:R1",
      field: "reactions",
      position: 0,
    });
    expect(validationFormula(index, index.document.pk)).toBeNull();
    expect(validationFormula(index, "unknown")).toBeNull();
    expect(validationGuidance(kinetic)).toContain("can prevent checking dimensional consistency");
    expect(validationGuidance({ ...kinetic, category: "unrecognized" })).toBeUndefined();
  });
});
