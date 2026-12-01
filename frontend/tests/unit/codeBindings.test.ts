import { describe, expect, it } from "vitest";

import type { Model } from "@/api/types";
import { bindCode } from "@/report/codeBindings";

const pk = (type: string, id: string) => `m/${type}:${id}`;

const model: Model = {
  pk: pk("Model", "m"),
  id: "m",
  listOfSpecies: ["PX", "class", "class_", "x"].map((id) => ({
    pk: pk("Species", id),
    id,
    compartment: "c",
  })),
  listOfParameters: ["t", "R_k", "e"].map((id) => ({ pk: pk("Parameter", id), id })),
  listOfReactions: [
    { pk: pk("Reaction", "Reaction1"), id: "Reaction1", equation: "PX →" },
    { pk: pk("Reaction", "Reaction10"), id: "Reaction10", equation: "→ PX" },
    {
      pk: pk("Reaction", "R"),
      id: "R",
      equation: "→ PX",
      kineticLaw: {
        pk: "m/Reaction:R/KineticLaw",
        listOfLocalParameters: [{ pk: "m/Reaction:R/LocalParameter:k", id: "k" }],
      },
    },
  ],
};

describe("generated code identity", () => {
  for (const format of ["python", "diffrax", "julia", "r"] as const) {
    it(`binds ${format} through its slot numbers and emitted aliases`, () => {
      const r = format === "r";
      const julia = format === "julia";
      const assignment = r ? "<-" : "=";
      const opener = r ? "c(" : "[";
      const closer = r ? ")" : "]";
      const alias = r || julia ? "class" : "class__";
      const index = r || julia ? 1 : 0;
      const item = (array: string, i: number) =>
        r ? `${array}[[${i + index}]]` : `${array}[${i + index}]`;
      const ids = (type: string, labels: string[]) => [
        `${julia ? "const " : ""}${type}IDS ${assignment} ${opener}`,
        ...labels.map((id) => `  "${id}", # metadata`),
        closer,
      ];
      const math = [
        `  ${alias} ${assignment} ${item("x", 0)}`,
        `  class_ ${assignment} ${item("x", 1)}`,
        `  x_ ${assignment} ${item("x", 2)}  # renamed x_`,
        `  t_ ${assignment} ${item("p", 0)}`,
        `  R_k ${assignment} ${item("p", 1)}`,
        `  R_k_ ${assignment} ${item("p", 2)}`,
        `  R ${assignment} R_k_ * ${alias} + R_k + x_ + t_ + 1e-5 # R_k_ and class_`,
        `  e ${assignment} ${item("p", 3)}`,
        `  ${r ? "as.numeric(c(" : julia ? "return Float64[" : `return ${format === "diffrax" ? "jnp" : "np"}.array([`}`,
        "    R",
        `  ${r ? "))" : julia ? "]" : "], dtype=float)"}`,
        r ? "}" : julia ? "end" : "",
      ];
      const initialAssignment = `  ${alias} ${assignment} 5`;
      const derivative = `  ${item("dx", 0)} ${assignment} ${alias}`;
      const header = (name: string) =>
        r
          ? `${name} <- function(t, x, p) {`
          : julia
            ? `function ${name}(x, p, t)`
            : `def ${name}(t, x, p):`;
      const lines = [
        ...ids("X", ["class", "class_", "x"]),
        ...ids("P", ["t", "R_k", "R_k_", "e"]),
        ...ids("Y", ["R"]),
        header("initial_values"),
        initialAssignment,
        header("f_dxdt"),
        derivative,
        header("f_y"),
        ...math,
        r ? "other <- function(x_) {" : julia ? "function other(x_)" : "def other(x_):",
        "  return x_",
      ];
      const result = bindCode(lines, format, model);
      const initRefs = result.lines.get(lines.indexOf(initialAssignment))!;
      const dxRefs = result.lines.get(lines.indexOf(derivative))!;
      expect(initRefs.map(({ pk, role }) => [pk, role])).toEqual([
        [pk("Species", "class"), "initial"],
      ]);
      expect(dxRefs.map(({ pk, role }) => [pk, role])).toEqual([
        [pk("Species", "class"), "derivative"],
        [pk("Species", "class"), undefined],
      ]);
      const rate = lines.indexOf(math[6]!);
      const refs = result.lines.get(rate)!;
      expect(refs.map(({ pk }) => pk)).toEqual([
        pk("Reaction", "R"),
        "m/Reaction:R/LocalParameter:k",
        pk("Species", "class"),
        pk("Parameter", "R_k"),
        pk("Species", "x"),
        pk("Parameter", "t"),
      ]);
      expect(refs.map(({ start, end }) => lines[rate]!.slice(start, end))).toEqual([
        "R",
        "R_k_",
        alias,
        "R_k",
        "x_",
        "t_",
      ]);
      expect(result.lines.has(lines.length - 1)).toBe(false);
      const state = lines.indexOf(math[0]!);
      expect(result.lines.get(state)?.map((ref) => ref.pk)).toEqual([
        pk("Species", "class"),
        pk("Species", "class"),
      ]);
      expect(result.first.get(pk("Species", "class_"))).toBe(state + 1);
    });
  }

  for (const format of ["latex", "typst", "markdown"] as const) {
    it(`links complete ${format} atoms in generated math`, () => {
      const typst = format === "typst";
      const latex = format === "latex";
      const tick = String.fromCharCode(96);
      const quantity = typst ? 'upright("PX")' : "\\mathrm{PX}";
      const reaction = (id: string) => (typst ? `v_("${id}")` : `v_{\\mathrm{${id}}}`);
      const table = (id: string, symbol: string) =>
        latex
          ? `  $${symbol}$ & \\texttt{${id}} & item`
          : typst
            ? `  [$${symbol}$], [${tick}${id}${tick}], [item],`
            : `| $${symbol}$ | ${tick}${id}${tick} | item |`;
      const equation = `${quantity} = ${reaction("Reaction1")} + ${reaction("Reaction10")}`;
      const openMath = latex ? "\\begin{align*}" : typst ? "$" : "$$";
      const closeMath = latex ? "\\end{align*}" : openMath;
      const lines = [
        `Notes contain $${quantity}$ or ${reaction("Reaction1")} before generated tables.`,
        table("PX", quantity),
        table("Reaction1", reaction("Reaction1")),
        table("Reaction10", reaction("Reaction10")),
        "The initial assignments set the values at $t = 0$:",
        openMath,
        `${quantity} = 4`,
        closeMath,
        "The assignment rules hold at every time $t$:",
        openMath,
        `${equation}${latex ? ` % ${quantity}` : typst ? ` // ${quantity}` : ""}`,
        closeMath,
        `Narrative ${quantity} only.`,
      ];
      const refs = bindCode(lines, format, model).lines;
      expect(refs.has(0)).toBe(false);
      expect(refs.has(12)).toBe(false);
      expect(refs.get(6)?.map(({ pk, role }) => [pk, role])).toEqual([
        [pk("Species", "PX"), "initial"],
      ]);
      expect(refs.get(10)?.map((ref) => ref.pk)).toEqual([
        pk("Species", "PX"),
        pk("Reaction", "Reaction1"),
        pk("Reaction", "Reaction10"),
      ]);
      expect(refs.get(10)?.every(({ role }) => role === undefined)).toBe(true);
    });
  }
});

it("binds only verified main-module Antimony symbols, excluding strings, comments and child modules", () => {
  const lines = [
    "model child()",
    "  PX = 1;",
    "end",
    "model *m()",
    "  species PX in c;",
    "  PX = t; // PX is metadata here",
    '  PX is "α PX, t"; t = 2;',
    "  /* PX",
    "  t */ PX = 3;",
    "end",
  ];
  const bound = bindCode(lines, "antimony", model);
  expect(bound.lines.has(1)).toBe(false);
  expect(bound.lines.get(4)?.[0]?.role).toBeUndefined();
  expect(bound.lines.get(5)?.map(({ role }) => role)).toEqual(["initial", "initial"]);
  expect(bound.lines.get(6)?.map(({ role }) => role)).toEqual([undefined, "initial"]);
  expect(bound.lines.get(5)?.map((ref) => lines[5]!.slice(ref.start, ref.end))).toEqual([
    "PX",
    "t",
  ]);
  expect(bound.lines.get(6)?.map((ref) => lines[6]!.slice(ref.start, ref.end))).toEqual([
    "PX",
    "t",
  ]);
  expect(bound.lines.get(8)?.map((ref) => lines[8]!.slice(ref.start, ref.end))).toEqual(["PX"]);
});
