import { createRuntime } from "sbmlsim-core";
import { createCompiler } from "sbmlsim-core/compile";
import {
  DRAW_SEED,
  MAX_SIMULATION_CONTROLS,
  MAX_SIMULATION_ELEMENTS,
  MAX_SIMULATION_MODEL_BYTES,
  MAX_SIMULATION_ROWS,
  MAX_SIMULATION_SERIES,
  MAX_SIMULATION_VALUES,
  checkSettings,
  type CompiledEntity,
  type Description,
  type Inspection,
  type LocalValue,
  type WorkerRequest,
} from "./protocol";
import {
  applyLocalValues,
  authoredEntities,
  authoredId,
  declaredNumber,
  initialAssignments,
  localParameters,
  selectedSource,
  type AuthoredModel,
} from "./source";
import type {
  SimulationControl,
  SimulationObject,
  SimulationResult,
  SimulationSeries,
} from "./types";

type InspectRequest = Extract<WorkerRequest, { kind: "inspect" }>;
type RunRequest = Extract<WorkerRequest, { kind: "run" }>;
const ENGINE_MEMORY_PAGES = 4096; // A 256 MiB budget for each isolated engine.

/** The hidden parameters of the draws of distrib, the uniform number and its inverse CDF. */
function drawParameters(description: Description): Set<string> {
  return new Set(
    (description.draws ?? []).flatMap((draw) => [`distrib__u__${draw}`, `distrib__x__${draw}`]),
  );
}

async function compile(xml: string, module: WebAssembly.Module) {
  const compiler = await createCompiler({ compiler: module });
  const started = performance.now();
  const { wasm, description } = compiler.compile(xml, { parameterJacobian: false });
  const compileMs = performance.now() - started;
  const model = description as Description;
  if (model.contract !== "model/2")
    throw new Error("The browser simulator returned an unsupported model.");
  if (model.n_algebraic)
    throw new Error(
      "This model contains algebraic constraints. Simulation supports ordinary differential equations.",
    );
  if (
    wasm.byteLength > MAX_SIMULATION_MODEL_BYTES ||
    model.states.length + model.parameters.length + model.selections.length >
      MAX_SIMULATION_ELEMENTS
  ) {
    throw new Error("The compiled model exceeds the browser simulation size limit.");
  }
  return { wasm, description: model, compileMs };
}

function objectKey(type: SimulationObject["type"], id: string, reactionId = ""): string {
  return `${type}:${reactionId}:${id}`;
}

function scopedObjects(objects: readonly SimulationObject[]) {
  const unique = new Map<string, SimulationObject | null>();
  for (const object of objects) {
    const key = objectKey(object.type, object.id, object.reactionId);
    unique.set(key, unique.has(key) ? null : object);
  }
  return unique;
}

function entityType(entity: CompiledEntity) {
  return typeof entity.kind === "object" ? "species" : entity.kind;
}

function selectionId(entity: CompiledEntity) {
  return typeof entity.kind === "object" && !entity.kind.species.has_only_substance_units
    ? `[${entity.id}]`
    : entity.id;
}

function unit(description: Description, id: string): string | undefined {
  const value = description.units[id];
  return typeof value === "string" && value ? value : undefined;
}

function metadata(
  description: Description,
  authored: AuthoredModel,
  objects: readonly SimulationObject[],
) {
  const canonical = scopedObjects(objects);
  const species = authoredEntities(authored, "species");
  const parameters = authoredEntities(authored, "parameter");
  const compartments = authoredEntities(authored, "compartment");
  const reactions = authoredEntities(authored, "reaction");
  const assignments = initialAssignments(authored);
  const compiledAssignments = new Set(description.initial_assignments);
  const controls: SimulationControl[] = [];
  const series: SimulationSeries[] = [];
  const computed: SimulationSeries[] = [];
  const localTargets: Inspection["artifact"]["localTargets"] = [];
  const selections = new Set(description.selections.map(({ id }) => id));
  const states = new Set(description.states.map(({ id }) => id));
  const entities = new Set<string>();
  const draws = drawParameters(description);

  for (const entity of [...description.states, ...description.parameters]) {
    entities.add(entity.id);
    if (draws.has(entity.id)) continue;
    const type = entityType(entity);
    const element =
      type === "species"
        ? species.get(entity.id)
        : type === "parameter"
          ? parameters.get(entity.id)
          : type === "compartment"
            ? compartments.get(entity.id)
            : undefined;
    const object =
      element && type !== "species_reference"
        ? canonical.get(objectKey(type, entity.id))
        : undefined;
    const label = object?.name || element?.getAttribute("name") || entity.id;
    const state = states.has(entity.id);
    const selected = selectionId(entity);

    if ((state || !entity.settable) && selections.has(selected))
      (state ? series : computed).push({
        id: selected,
        pk: object?.pk,
        label,
        kind: state ? "state" : "computed",
        unit: unit(description, selected),
      });

    if (type === "species_reference") continue;
    const kind = state || type === "species" ? "initial" : "parameter";
    let target = selected;
    let attribute = type === "compartment" ? "size" : "value";
    if (type === "species") {
      if (element?.hasAttribute("initialAmount")) target = entity.id;
      else if (element?.hasAttribute("initialConcentration")) target = `[${entity.id}]`;
      attribute = target === entity.id ? "initialAmount" : "initialConcentration";
    } else if (
      type === "compartment" &&
      !element?.hasAttribute("size") &&
      element?.hasAttribute("volume")
    ) {
      attribute = "volume";
    }

    const assigned = assignments.has(entity.id) || compiledAssignments.has(entity.id);
    const value = entity.settable && !assigned ? declaredNumber(element, attribute) : null;
    controls.push({
      id: target,
      ...(selected !== target ? { symbolId: selected } : {}),
      pk: object?.pk,
      label,
      kind,
      value,
      editable: entity.settable,
      unit: unit(description, target),
      reason: !entity.settable
        ? undefined
        : assigned
          ? "The model computes this initial value. You can override it for this run."
          : value === null
            ? "No finite authored value is shown."
            : undefined,
    });
  }

  for (const { id } of description.selections) {
    if (entities.has(id) || id.startsWith("[")) continue;
    const reaction = reactions.get(id);
    const object = reaction && canonical.get(objectKey("reaction", id));
    const label = object?.name || reaction?.getAttribute("name") || id;
    series.push({
      id,
      pk: object?.pk,
      label,
      kind: "reaction",
      unit: unit(description, id),
    });
    if (!reaction) continue;
    for (const [parameterId, parameter] of localParameters(reaction, authored.levelOne)) {
      const local = canonical.get(objectKey("localParameter", parameterId, id));
      const control = `local:${id}:${parameterId}`;
      const value = declaredNumber(parameter, "value");
      controls.push({
        id: control,
        pk: local?.pk,
        label: `${label} / ${local?.name || parameter.getAttribute("name") || parameterId}`,
        kind: "parameter",
        value,
        editable: true,
        unit: parameter.getAttribute("units") || undefined,
        reason: value === null ? "No finite authored value is shown." : undefined,
      });
      localTargets.push([control, id, parameterId]);
    }
  }
  // a draw `<target>__<n>` of the compiler draws the initial value of the element `<target>`
  const drawn = new Set<string>();
  for (const draw of description.draws ?? []) {
    const target = draw.replace(/__\d+$/, "");
    for (const type of ["parameter", "species", "compartment"] as const) {
      const pk = canonical.get(objectKey(type, target))?.pk;
      if (pk) drawn.add(pk);
    }
  }
  return { controls, series: [...series, ...computed], localTargets, drawn: [...drawn] };
}

export async function inspectModel({
  source,
  objects,
  modelKind,
  compiler,
}: InspectRequest): Promise<Inspection> {
  const { xml, authored } = selectedSource(source, modelKind);
  const { wasm, description, compileMs } = await compile(xml, compiler);
  const expectedId = authoredId(authored.model, authored.levelOne);
  if (expectedId != null && description.id !== expectedId)
    throw new Error("The compiled model does not match the selected SBML model.");
  const { controls, series, localTargets, drawn } = metadata(description, authored, objects);
  if (series.length === 0)
    throw new Error(
      "This model has no state variables, reaction rates, or calculated quantities to simulate.",
    );
  return {
    model: {
      controls: controls.slice(0, MAX_SIMULATION_CONTROLS),
      series: series.slice(0, MAX_SIMULATION_SERIES),
      compileMs,
      timeUnit: description.time_unit || unit(description, "time"),
      omittedControls: Math.max(0, controls.length - MAX_SIMULATION_CONTROLS),
      omittedSeries: Math.max(0, series.length - MAX_SIMULATION_SERIES),
      ...(description.draws?.length ? { draws: { seed: DRAW_SEED, pks: drawn } } : {}),
    },
    artifact: { wasm, description, xml: localTargets.length ? xml : undefined, localTargets },
  };
}

export async function simulateModel({
  model,
  artifact,
  compiler,
  engine,
  mathlib,
  settings,
  overrides,
}: RunRequest): Promise<SimulationResult> {
  checkSettings(settings);
  if (model.series.length > MAX_SIMULATION_SERIES)
    throw new Error("Too many simulation series were requested.");
  const editable = new Set(model.controls.filter(({ editable }) => editable).map(({ id }) => id));
  const local = new Map(
    artifact.localTargets.map(([key, reactionId, id]) => [key, { reactionId, id }]),
  );
  const localValues: LocalValue[] = [];
  const preinit: [string, number][] = [];
  for (const [key, value] of overrides) {
    if (!editable.delete(key) || !Number.isFinite(value) || value < 0)
      throw new Error(
        "Simulation overrides require editable targets and finite nonnegative values.",
      );
    const parameter = local.get(key);
    if (parameter) localValues.push({ ...parameter, value });
    else preinit.push([key, value]);
  }
  let { wasm, description } = artifact;
  let compileMs = model.compileMs;
  if (localValues.length) {
    if (!compiler || !artifact.xml)
      throw new Error("The source for local parameter overrides is unavailable.");
    ({ wasm, description, compileMs } = await compile(
      applyLocalValues(artifact.xml, localValues),
      compiler,
    ));
  }
  const runtime = await createRuntime({
    engine,
    mathlib,
    maxMemoryPages: ENGINE_MEMORY_PAGES,
    console: { log() {}, error() {} },
  });
  const instance = await runtime.instantiate(wasm, description);
  const { start, end } = settings;
  const selections = ["time", ...model.series.map(({ id }) => id)];
  const request = {
    contract: "simulation/1",
    // A model without draws gets no seed: the engine then orders simultaneous events as before.
    ...(description.draws?.length ? { seed: DRAW_SEED } : {}),
    start,
    end,
    output: "integrator_steps",
    preinit,
    changes: [],
    steady_state: null,
    selections,
    settings: {
      relative_tolerance: 1e-8,
      absolute_tolerance: { scalar: 1e-12 },
      maximum_num_steps: 20_000,
      maximum_time_step: 0,
      initial_time_step: 0,
      stiff: true,
      linear_solver: "auto",
      jacobian: "auto",
    },
  };
  const started = performance.now();
  // Borrowed, not copied: the values are read into the series before the next engine call.
  const result = instance.simulate(request, { borrow: true });
  let simulationMs = performance.now() - started;
  const width = selections.length;
  const { nRows, columns, values } = result;
  if (nRows > MAX_SIMULATION_ROWS || nRows * width > MAX_SIMULATION_VALUES)
    throw new Error("The time course exceeded the browser simulation output limit.");
  if (
    !Number.isSafeInteger(nRows) ||
    nRows < 1 ||
    columns.length !== width ||
    values.length !== nRows * width ||
    columns.some((column, i) => column !== selections[i])
  ) {
    throw new Error(
      "The simulator returned a time course with unexpected columns or sample times.",
    );
  }
  const time = new Float64Array(nRows);
  const series = model.series.map((item) => ({ ...item, values: new Float64Array(nRows) }));
  for (let row = 0; row < nRows; row += 1) {
    const offset = row * width;
    const t = values[offset]!;
    // At an event, adjacent rows may show the state before and after the jump.
    if (!Number.isFinite(t) || t < start || t > end || (row > 0 && t < time[row - 1]!))
      throw new Error("The simulator returned an invalid time axis.");
    time[row] = t;
    for (let column = 0; column < series.length; column += 1)
      series[column]!.values[row] = values[offset + column + 1]!;
  }
  const available = new Set(description.selections.map(({ id }) => id));
  const controls = model.controls.slice(0, MAX_SIMULATION_CONTROLS);
  const initialSelections = [
    "time",
    ...new Set(
      [
        ...controls.flatMap(({ id, symbolId }) => (symbolId ? [id, symbolId] : [id])),
        ...model.series.map(({ id }) => id),
      ].filter((id) => available.has(id)),
    ),
  ];
  const initialValues: NonNullable<SimulationResult["initialValues"]> = [];
  if (initialSelections.length > 1) {
    // Keep input and expression quantities distinct, even if the plot starts later.
    const initialStarted = performance.now();
    const initial = instance.simulate({
      ...request,
      start: 0,
      end: 0,
      output: { times: [0] },
      selections: initialSelections,
    });
    simulationMs += performance.now() - initialStarted;
    if (
      initial.nRows !== 1 ||
      initial.columns.length !== initialSelections.length ||
      initial.values.length !== initialSelections.length ||
      initial.values[0] !== 0 ||
      initial.columns.some((column, i) => column !== initialSelections[i])
    ) {
      throw new Error("The simulator returned unexpected initial values.");
    }
    for (let column = 1; column < initialSelections.length; column += 1) {
      const value = initial.values[column]!;
      if (Number.isFinite(value)) initialValues.push([initialSelections[column]!, value]);
    }
  }
  const overridden = new Map(overrides);
  for (const { id, value } of controls) {
    if (!local.has(id)) continue;
    const initial = overridden.get(id) ?? value;
    if (initial !== null) initialValues.push([id, initial]);
  }
  return { time, series, initialValues, compileMs, simulationMs };
}
