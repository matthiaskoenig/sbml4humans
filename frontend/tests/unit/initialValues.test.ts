import { describe, expect, it } from "vitest";

import type { OdeEquation } from "@/api/types";
import { initialExpressionLatex, initialValueFor } from "@/report/initial-values";

const pk = "m/Species:x";
const ode: OdeEquation = {
  variable: pk,
  lhs: "dx/dt",
  lines: ["1"],
  origin: "reactions",
};
const literal: OdeEquation = {
  variable: pk,
  lhs: "x",
  lines: ["0"],
  origin: "initial_value",
};

describe("initial values", () => {
  it("retains literal zero and the native precision of scientific notation", () => {
    expect(initialValueFor({ odes: [ode], initial: [literal] }, pk)).toEqual({
      kind: "literal",
      value: "0",
    });
    const scientific = { ...literal, lines: [String.raw`-1.234567890123 \times 10^{-12}`] };
    expect(initialValueFor({ odes: [ode], initial: [scientific] }, pk)).toEqual({
      kind: "literal",
      value: "-1.234567890123e-12",
    });
  });

  it("uses the initial assignment even when its formula is a number", () => {
    const assignment: OdeEquation = { ...literal, lines: ["2"], origin: "initial_assignment" };
    for (const initial of [
      [literal, assignment],
      [assignment, literal],
    ]) {
      expect(initialValueFor({ odes: [ode], initial }, pk)).toEqual({
        kind: "expression",
        equation: assignment,
      });
    }
  });

  it("does not bind unlinked or ambiguous flattened states by their printed names", () => {
    const unlinked = { ...literal, variable: null };
    const otherScope = { ...literal, variable: "sub/Species:x" };
    const sameSource = { ...ode, lhs: "dinstance_x/dt" };
    expect(initialValueFor({ odes: [ode], initial: [unlinked, otherScope] }, pk)).toEqual({
      kind: "missing",
    });
    expect(initialValueFor({ odes: [ode, sameSource], initial: [literal] }, pk)).toBeUndefined();
    expect(initialValueFor({ odes: [ode], initial: [unlinked] }, null)).toBeUndefined();
    expect(
      initialValueFor({ odes: [ode], initial: [literal, { ...literal, lhs: "instance_x" }] }, pk),
    ).toBeUndefined();
  });

  it("preserves source conversion math and bounds the preview", () => {
    const equation = {
      ...literal,
      lines: [String.raw`\frac{3}{\htmlData{pk=m/Compartment:V}{V}}`],
    };
    expect(initialValueFor({ odes: [ode], initial: [equation] }, pk)).toEqual({
      kind: "expression",
      equation,
    });
    expect(initialExpressionLatex(equation, 100)).toBe(String.raw`\frac{3}{{V}}`);
    expect(initialExpressionLatex(equation, 10)).toBeUndefined();
  });
});
