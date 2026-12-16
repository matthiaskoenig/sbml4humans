// @vitest-environment node
import { readFile } from "node:fs/promises";
import * as solver from "sbmlsim-core";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { withCompilerMemoryLimit } from "@/simulation/compilerMemory";
import { inspectModel, simulateModel } from "@/simulation/engine";
import { checkSettings, MAX_SIMULATION_ROWS, MAX_SIMULATION_SERIES } from "@/simulation/protocol";
import type { SimulationObject } from "@/simulation/types";

vi.mock("sbmlsim-core", { spy: true });

const core = "http://www.sbml.org/sbml/level3/version2/core";
const comp = "http://www.sbml.org/sbml/level3/version1/comp/version1";
const math = "http://www.w3.org/1998/Math/MathML";
const compartment =
  '<listOfCompartments><compartment id="c" size="1" constant="true"/></listOfCompartments>';
const objects: SimulationObject[] = [
  { pk: "left:A", id: "A", type: "species" },
  { pk: "left:B", id: "B", type: "species" },
  { pk: "left:k", id: "k", type: "parameter" },
  { pk: "left:R1", id: "R1", type: "reaction" },
  { pk: "left:R2", id: "R2", type: "reaction" },
  { pk: "left:R1/k", id: "k", reactionId: "R1", type: "localParameter" },
  { pk: "left:R2/k", id: "k", reactionId: "R2", type: "localParameter" },
];

function bundle(xml: string, modelId = "decay"): string {
  return JSON.stringify({
    location: "./selected.xml",
    modelId,
    documents: [
      { location: "./other.xml", xml: "<other/>" },
      { location: "./selected.xml", xml },
    ],
  });
}

function species(id: string, initial: string): string {
  return `<species id="${id}" compartment="c" ${initial} hasOnlySubstanceUnits="false" boundaryCondition="false" constant="false"/>`;
}

function reaction(id: string, reactant: string, k: number): string {
  return `<reaction id="${id}" reversible="false">
    <listOfReactants><speciesReference species="${reactant}" stoichiometry="1" constant="true"/></listOfReactants>
    <kineticLaw>
      <math xmlns="${math}"><apply><times/><ci>k</ci><ci>${reactant}</ci></apply></math>
      <listOfLocalParameters><localParameter id="k" value="${k}"/></listOfLocalParameters>
    </kineticLaw>
  </reaction>`;
}

const body = `${compartment}
  <listOfSpecies>
    ${species("A", 'initialConcentration="10"')}
    ${species("B", 'initialConcentration="0"')}
  </listOfSpecies>
  <listOfParameters><parameter id="k" value="100" constant="true"/></listOfParameters>
  <listOfInitialAssignments><initialAssignment symbol="B"><math xmlns="${math}"><cn>2</cn></math></initialAssignment></listOfInitialAssignments>
  <listOfReactions>${reaction("R1", "A", 0.5)}${reaction("R2", "B", 0.2)}</listOfReactions>`;
const model = `<sbml xmlns="${core}" level="3" version="2"><model id="decay">${body}</model></sbml>`;

let compiler: WebAssembly.Module;
let engine: WebAssembly.Module;
let mathlib: WebAssembly.Module;
beforeAll(async () => {
  const load = async (library: string) => {
    const url = new URL(import.meta.resolve(`sbmlsim-core/runtime/${library}.wasm`));
    const buffer = await readFile(url);
    return WebAssembly.compile(library === "compiler" ? withCompilerMemoryLimit(buffer) : buffer);
  };
  [compiler, engine, mathlib] = await Promise.all([
    load("compiler"),
    load("engine"),
    load("mathlib"),
  ]);
});

describe("browser simulation engine", () => {
  it("retains the adaptive trajectory of Wolf's glycolytic oscillator within the output budget", async () => {
    const xml = await readFile(
      new URL("../../public/data/models/examples/BIOMD0000000206_url.xml", import.meta.url),
      "utf8",
    );
    const inspected = await inspectModel({
      kind: "inspect",
      source: bundle(xml, "Wolf2000_Glycolytic_Oscillations"),
      objects: [],
      compiler,
    });
    const result = await simulateModel({
      kind: "run",
      ...inspected,
      engine,
      mathlib,
      settings: { start: 0, end: 10 },
      overrides: [],
    });
    expect(result.time.length).toBeGreaterThan(20_001);
    expect(result.time.length).toBeLessThanOrEqual(MAX_SIMULATION_ROWS);
    expect(result.time[0]).toBe(0);
    expect(result.time.at(-1)).toBe(10);
    const atp = result.series.find(({ id }) => id === "[at]")!;
    expect(atp.values[0]).toBe(2);
    expect(atp.values.at(-1)).toBeCloseTo(2.747015354, 5);
  });

  it("limits the compiler's internal memory", async () => {
    const { exports } = await WebAssembly.instantiate(compiler);
    const memory = exports.memory as WebAssembly.Memory;
    expect(() => memory.grow(4096)).toThrow(RangeError);
  });

  it("runs analytic decay, maps true rates and isolates overrides by kinetic-law scope", async () => {
    const inspected = await inspectModel({
      kind: "inspect",
      source: bundle(model),
      objects,
      compiler,
    });
    expect(inspected.model.series).toEqual([
      expect.objectContaining({ id: "[A]", pk: "left:A", kind: "state" }),
      expect.objectContaining({ id: "[B]", pk: "left:B", kind: "state" }),
      expect.objectContaining({ id: "R1", pk: "left:R1", kind: "reaction" }),
      expect.objectContaining({ id: "R2", pk: "left:R2", kind: "reaction" }),
    ]);
    expect(inspected.model.controls).toContainEqual(
      expect.objectContaining({ id: "local:R1:k", pk: "left:R1/k", value: 0.5, editable: true }),
    );
    expect(inspected.model.controls).toContainEqual(
      expect.objectContaining({ id: "[B]", value: null, editable: true }),
    );
    const run = (overrides: [string, number][]) =>
      simulateModel({
        kind: "run",
        ...inspected,
        overrides,
        compiler,
        engine,
        mathlib,
        settings: { start: 0, end: 2 },
      });
    const baseline = await run([]);
    expect(new Map(baseline.initialValues).get("[B]")).toBe(2);
    expect(baseline.time.length).toBeGreaterThan(3);
    expect(baseline.time[0]).toBe(0);
    expect(baseline.time.at(-1)).toBe(2);
    const firstStep = baseline.time[1]! - baseline.time[0]!;
    expect(
      baseline.time.some(
        (time, index) => index > 1 && time - baseline.time[index - 1]! > 2 * firstStep,
      ),
    ).toBe(true);
    expect(baseline.series[0]!.values.at(-1)).toBeCloseTo(10 * Math.exp(-1), 6);
    expect(baseline.series[2]!.values[0]).toBe(5);
    expect(baseline.series[3]!.values[0]).toBe(0.4);
    const overridden = await run([
      ["local:R1:k", 1],
      ["[A]", 4],
      ["[B]", 3],
      ["k", 2],
    ]);
    expect(new Map(overridden.initialValues).get("[B]")).toBe(3);
    expect(new Map(overridden.initialValues).get("local:R1:k")).toBe(1);
    expect(overridden.series[0]!.values.at(-1)).toBeCloseTo(4 * Math.exp(-2), 6);
    expect(overridden.series[2]!.values[0]).toBe(4);
    expect(overridden.series[3]!.values[0]).toBeCloseTo(0.6, 12);
    expect((await run([])).series[0]!.values).toEqual(baseline.series[0]!.values);
    await expect(run([["[A]", -1]])).rejects.toThrow("nonnegative");
    await expect(run([["local:R1:k", -1]])).rejects.toThrow("nonnegative");
  });

  it("reads scoped assignment rules and resolves the effective initial values at time zero", async () => {
    const source = `<sbml xmlns="${core}" level="3" version="2"><model id="decay">
      <listOfCompartments>
        <compartment id="c" size="2" constant="true"/>
        <compartment id="v" constant="false"/>
      </listOfCompartments>
      <listOfSpecies>
        ${species("S", 'initialAmount="4"')}
        <species id="D" compartment="c" hasOnlySubstanceUnits="false" boundaryCondition="true" constant="false"/>
      </listOfSpecies>
      <listOfParameters>
        <parameter id="k" value="3" constant="true"/>
        <parameter id="I" constant="true"/>
        <parameter id="a" constant="false"/>
        <parameter id="b" constant="false"/>
      </listOfParameters>
      <listOfInitialAssignments><initialAssignment symbol="I">
        <math xmlns="${math}"><apply><plus/><ci>k</ci><cn>1</cn></apply></math>
      </initialAssignment></listOfInitialAssignments>
      <listOfRules>
        <assignmentRule variable="b"><math xmlns="${math}"><apply><times/><ci>k</ci><ci>S</ci></apply></math></assignmentRule>
        <assignmentRule variable="a"><math xmlns="${math}"><apply><plus/><ci>b</ci><cn>2</cn></apply></math></assignmentRule>
        <assignmentRule variable="D"><math xmlns="${math}"><ci>a</ci></math></assignmentRule>
        <assignmentRule variable="v"><math xmlns="${math}"><ci>D</ci></math></assignmentRule>
      </listOfRules>
      <listOfReactions>${reaction("R", "S", 0.5)}</listOfReactions>
    </model></sbml>`;
    const inspected = await inspectModel({
      kind: "inspect",
      source: bundle(source),
      objects: [
        { id: "S", pk: "model:S", type: "species" },
        { id: "D", pk: "model:D", type: "species" },
        { id: "v", pk: "model:v", type: "compartment" },
        { id: "a", pk: "model:a", type: "parameter" },
        { id: "b", pk: "model:b", type: "parameter" },
        { id: "I", pk: "model:I", type: "parameter" },
      ],
      compiler,
    });
    expect(inspected.model.series.slice(0, 2).map(({ id, kind }) => [id, kind])).toEqual([
      ["[S]", "state"],
      ["R", "reaction"],
    ]);
    for (const [id, pk] of [
      ["a", "model:a"],
      ["b", "model:b"],
      ["[D]", "model:D"],
      ["v", "model:v"],
    ])
      expect(inspected.model.series).toContainEqual(
        expect.objectContaining({ id, pk, kind: "computed" }),
      );
    expect(inspected.model.controls).toContainEqual(
      expect.objectContaining({ id: "I", value: null, editable: true }),
    );
    expect(inspected.model.controls).toContainEqual(
      expect.objectContaining({ id: "a", value: null, editable: false }),
    );

    const run = (k: number) =>
      simulateModel({
        kind: "run",
        ...inspected,
        overrides: [["k", k]],
        engine,
        mathlib,
        settings: { start: 0.25, end: 2 },
      });
    const check = (result: Awaited<ReturnType<typeof run>>, k: number) => {
      expect(result.time[0]).toBe(0.25);
      const initial = new Map(result.initialValues);
      expect(initial.get("S")).toBe(4);
      expect(initial.get("[S]")).toBe(2);
      expect(initial.get("I")).toBe(k + 1);
      expect(initial.get("b")).toBe(2 * k);
      expect(initial.get("a")).toBe(2 * k + 2);
      const values = new Map(result.series.map(({ id, values }) => [id, values]));
      const b = values.get("b")!;
      const a = values.get("a")!;
      expect(b.at(-1)).toBeCloseTo(k * values.get("[S]")!.at(-1)!, 12);
      expect(a.at(-1)).toBeCloseTo(b.at(-1)! + 2, 12);
      expect(a.at(-1)).toBeLessThan(a[0]!);
      expect(values.get("[D]")!.at(-1)).toBeCloseTo(a.at(-1)!, 12);
      expect(values.get("v")!.at(-1)).toBeCloseTo(a.at(-1)!, 12);
      return a.at(-1)!;
    };
    expect(check(await run(5), 5)).toBeGreaterThan(check(await run(3), 3));
  });

  it.each([
    { start: -1, end: 1 },
    { start: 1, end: 1 },
    { start: 2, end: 1 },
    { start: Number.NaN, end: 1 },
    { start: 0, end: Infinity },
  ])("rejects invalid time bounds $start to $end", (settings) => {
    expect(() => checkSettings(settings)).toThrow("finite times");
  });

  it("preserves event rows and rejects invalid or oversized solver output", async () => {
    const { model: inspected, artifact } = await inspectModel({
      kind: "inspect",
      source: bundle(model),
      objects,
      compiler,
    });
    const request = {
      kind: "run" as const,
      model: inspected,
      artifact,
      overrides: [],
      engine,
      mathlib,
      settings: { start: 0, end: 2 },
    };
    const columns = ["time", ...inspected.series.map(({ id }) => id)];
    const simulate = vi.fn();
    const simulateWithInitial = ({
      selections,
      output,
    }: {
      selections: string[];
      output: unknown;
    }) =>
      output === "integrator_steps"
        ? simulate()
        : { columns: selections, nRows: 1, values: new Float64Array(selections.length) };
    const runtime = vi.mocked(solver.createRuntime).mockResolvedValue({
      instantiate: async () => ({ simulate: simulateWithInitial }),
    });
    const rows = (times: number[]) => ({
      columns,
      nRows: times.length,
      values: Float64Array.from(times.flatMap((time, index) => [time, index, 0, 0, 0])),
    });
    try {
      simulate.mockReturnValue(rows([0, 1, 1, 2]));
      const event = await simulateModel(request);
      expect([...event.time]).toEqual([0, 1, 1, 2]);
      expect([...event.series[0]!.values]).toEqual([0, 1, 2, 3]);
      for (const times of [
        [0, 1, 0.5],
        [0, NaN, 2],
        [-1, 1, 2],
        [0, 1, 3],
      ]) {
        simulate.mockReturnValue(rows(times));
        await expect(simulateModel(request)).rejects.toThrow("invalid time axis");
      }
      simulate.mockReturnValue({ ...rows([]), nRows: MAX_SIMULATION_ROWS + 1 });
      await expect(simulateModel(request)).rejects.toThrow("output limit");
      simulate.mockReturnValue({ ...rows([]), nRows: MAX_SIMULATION_ROWS });
      const series = Array.from({ length: MAX_SIMULATION_SERIES }, () => inspected.series[0]!);
      await expect(simulateModel({ ...request, model: { ...inspected, series } })).rejects.toThrow(
        "output limit",
      );
    } finally {
      runtime.mockRestore();
    }
  });

  it("compiles only the selected definition and refuses ambiguous model selection", async () => {
    const document = `<sbml xmlns="${core}" xmlns:comp="${comp}" level="3" version="2" comp:required="true">
      <model id="decay"/>
      <comp:listOfModelDefinitions><comp:modelDefinition id="decay">${body}</comp:modelDefinition></comp:listOfModelDefinitions>
    </sbml>`;
    const request = { kind: "inspect" as const, source: bundle(document), objects, compiler };
    await expect(inspectModel(request)).rejects.toThrow("identify the selected model definition");
    const selected = await inspectModel({ ...request, modelKind: "modelDefinition" });
    expect(selected.model.series.map(({ pk }) => pk)).toEqual([
      "left:A",
      "left:B",
      "left:R1",
      "left:R2",
    ]);
  });

  it("runs a model which draws initial values with one fixed seed", async () => {
    const distrib = "http://www.sbml.org/sbml/level3/version1/distrib/version1";
    const normal = `<csymbol encoding="text" definitionURL="http://www.sbml.org/sbml/symbols/distrib/normal">normal</csymbol>`;
    const document = `<sbml xmlns="${core}" xmlns:distrib="${distrib}" level="3" version="2" distrib:required="true"><model id="decay">${body.replace(
      "<cn>2</cn>",
      `<apply>${normal}<cn>2</cn><cn>0.1</cn></apply>`,
    )}</model></sbml>`;
    const inspect = () =>
      inspectModel({ kind: "inspect", source: bundle(document), objects, compiler });
    const { model: inspected, artifact } = await inspect();
    // the initial value of B is drawn: its element is the authored species
    expect(inspected.draws).toEqual({ seed: 0, pks: ["left:B"] });
    // the hidden parameters of the draw are no inputs of the model
    expect(inspected.controls.some(({ id }) => id.startsWith("distrib__"))).toBe(false);
    const run = (prepared: Awaited<ReturnType<typeof inspect>>) =>
      simulateModel({
        kind: "run",
        model: prepared.model,
        artifact: prepared.artifact,
        overrides: [],
        engine,
        mathlib,
        settings: { start: 0, end: 2 },
      });
    const first = await run({ model: inspected, artifact });
    const second = await run(await inspect());
    const drawn = first.series.find(({ id }) => id === "[B]")!.values[0]!;
    expect(drawn).not.toBe(2);
    expect(Math.abs(drawn - 2)).toBeLessThan(1);
    expect([...second.time]).toEqual([...first.time]);
    for (const [index, series] of first.series.entries())
      expect([...second.series[index]!.values]).toEqual([...series.values]);
    expect(second.initialValues).toEqual(first.initialValues);
  });

  it("gives a model without draws no seed", async () => {
    const { model: inspected } = await inspectModel({
      kind: "inspect",
      source: bundle(model),
      objects,
      compiler,
    });
    expect(inspected.draws).toBeUndefined();
  });

  it("keeps flattened state and rate identifiers separate from authored object keys", async () => {
    const document = `<sbml xmlns="${core}" xmlns:comp="${comp}" level="3" version="2" comp:required="true">
      <model id="outer"><comp:listOfSubmodels><comp:submodel comp:id="instance" comp:modelRef="decay"/></comp:listOfSubmodels></model>
      <comp:listOfModelDefinitions><comp:modelDefinition id="decay">${body}</comp:modelDefinition></comp:listOfModelDefinitions>
    </sbml>`;
    const inspected = await inspectModel({
      kind: "inspect",
      source: bundle(document, "outer"),
      objects,
      compiler,
      modelKind: "model",
    });
    expect(inspected.model.series.map(({ id, pk }) => [id, pk])).toEqual([
      ["[instance__A]", undefined],
      ["[instance__B]", undefined],
      ["instance__R1", undefined],
      ["instance__R2", undefined],
    ]);
  });
});
