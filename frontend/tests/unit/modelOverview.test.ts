import { describe, expect, it } from "vitest";

import { ReportIndex } from "@/report/index";
import { modelOverview } from "@/report/model-overview";
import { loadReport } from "./fixtures";

describe("the scientific model overview", () => {
  it("separates ODE states, assignment targets and fixed quantities in a kinetic model", () => {
    const report = loadReport("repressilator");
    report.models![0]!.listOfReactions![0]!.kineticLaw = null;
    report.odeSystem!.unsupported = [{ kind: "algebraic rule" }, { kind: "algebraic rule" }];
    const index = new ReportIndex(report);
    expect(modelOverview(index, index.mainModel!)).toMatchObject({
      kind: "Kinetic model",
      states: 6,
      assigned: 9,
      fixed: 8,
      rules: 9,
      events: 0,
      missingKineticLaws: 1,
      unsupported: ["algebraic rule"],
    });
  });

  it("does not confuse absent kinetic laws with missing rates in FBC or qualitative models", () => {
    for (const [fixture, kind] of [
      ["fbc_constraints_v3", "Constraint-based model"],
      ["qual_example", "Qualitative model"],
    ] as const) {
      const index = new ReportIndex(loadReport(fixture));
      expect(modelOverview(index, index.mainModel!)).toMatchObject({
        kind,
        states: null,
        statesUnavailable: false,
        missingKineticLaws: 0,
      });
    }
  });

  it("takes equation evidence only from the active entry's main model", () => {
    const report = loadReport("model_definitions");
    const definition = report.models!.find((model) => model.id === "m1")!;
    const reaction = loadReport("repressilator").models![0]!.listOfReactions![0]!;
    definition.listOfReactions = [{ ...reaction, pk: "m1/Reaction:R", id: "R" }];
    report.odeSystem = {
      odes: [{ variable: null, lhs: "dy/dt", lines: ["0"], origin: "reactions" }],
      unsupported: [{ kind: "main-only diagnostic" }],
    };
    const index = new ReportIndex(report);
    expect(modelOverview(index, definition)).toMatchObject({
      kind: "Kinetic model",
      states: null,
      statesUnavailable: true,
      unsupported: [],
      equationError: null,
    });
    expect(modelOverview(index, index.mainModel!)).toMatchObject({
      states: 1,
      statesUnavailable: false,
      unsupported: ["main-only diagnostic"],
    });
  });

  it("lists a draw of distrib as unsupported only where the simulation does not draw it", () => {
    const report = loadReport("repressilator");
    const [drawn, refused] = report.models![0]!.listOfParameters!.map(({ pk }) => pk);
    report.odeSystem!.unsupported = [{ kind: "distrib function", element: drawn }];
    const index = new ReportIndex(report);
    expect(modelOverview(index, index.mainModel!).unsupported).toEqual(["distrib function"]);
    expect(modelOverview(index, index.mainModel!, new Set([drawn!])).unsupported).toEqual([]);
    report.odeSystem!.unsupported.push({ kind: "distrib function", element: refused });
    const both = new ReportIndex(report);
    expect(modelOverview(both, both.mainModel!, new Set([drawn!])).unsupported).toEqual([
      "distrib function",
    ]);
  });
});
