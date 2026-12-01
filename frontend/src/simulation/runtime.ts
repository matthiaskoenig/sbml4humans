import { toRaw } from "vue";
import { exportSource } from "@/parsing/reader";
import { wasmBytes } from "@/parsing/wasm";
import { withCompilerMemoryLimit } from "./compilerMemory";
import CompilerWorker from "./worker?worker";
import {
  MAX_SIMULATION_CONTROLS,
  MAX_SIMULATION_ELEMENTS,
  MAX_SIMULATION_SOURCE_BYTES,
  SIMULATION_TIMEOUT_MS,
  checkSettings,
  type Inspection,
  type WorkerRequest,
  type WorkerResponse,
} from "./protocol";
import type {
  SimulationModel,
  SimulationResult,
  SimulationScope,
  SimulationSettings,
} from "./types";

export type {
  SimulationControl,
  SimulationModel,
  SimulationObject,
  SimulationResult,
  SimulationScope,
  SimulationSeries,
  SimulationSettings,
} from "./types";
export { MAX_SIMULATION_POINTS, MAX_SIMULATION_SERIES } from "./protocol";

type Library = "compiler" | "engine" | "mathlib";
const assets = {
  compiler: () => import("sbmlsim-core/runtime/compiler.wasm?url"),
  engine: () => import("sbmlsim-core/runtime/engine.wasm?url"),
  mathlib: () => import("sbmlsim-core/runtime/mathlib.wasm?url"),
};
const compiled = new Map<Library, Promise<WebAssembly.Module>>();
const models = new WeakMap<SimulationModel, Inspection>();

function library(name: Library): Promise<WebAssembly.Module> {
  const cached = compiled.get(name);
  if (cached) return cached;
  const pending = assets[name]()
    .then(({ default: url }) => wasmBytes(url))
    .then((bytes) =>
      WebAssembly.compile(name === "compiler" ? withCompilerMemoryLimit(bytes) : bytes),
    )
    .catch((error: unknown) => {
      if (compiled.get(name) === pending) compiled.delete(name);
      throw error;
    });
  compiled.set(name, pending);
  return pending;
}

function cancelled(signal: AbortSignal): Error {
  return signal.reason instanceof DOMException && signal.reason.name === "TimeoutError"
    ? new Error("Simulation exceeded its 45 second limit.")
    : new DOMException("Simulation cancelled.", "AbortError");
}

function cancellable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const cancel = () => reject(cancelled(signal));
    if (signal.aborted) cancel();
    else signal.addEventListener("abort", cancel, { once: true });
    void operation.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}

function request(
  input: WorkerRequest,
  signal: AbortSignal,
): Promise<Exclude<WorkerResponse, { kind: "error" }>> {
  if (signal.aborted) return Promise.reject(cancelled(signal));
  const worker = new CompilerWorker();
  return new Promise((resolve, reject) => {
    const finish = (error?: unknown, data?: Exclude<WorkerResponse, { kind: "error" }>) => {
      signal.removeEventListener("abort", cancel);
      worker.terminate();
      if (data) resolve(data);
      else reject(error);
    };
    const cancel = () => finish(cancelled(signal));
    signal.addEventListener("abort", cancel, { once: true });
    worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) =>
      data.kind === "error" ? finish(new Error(data.message)) : finish(undefined, data);
    worker.onerror = () => finish(new Error("The browser simulation worker stopped."));
    worker.onmessageerror = () =>
      finish(new Error("The browser could not read the simulation result."));
    try {
      worker.postMessage(input);
    } catch (error) {
      finish(error);
    }
  });
}

function operationSignal(signal: AbortSignal): AbortSignal {
  return AbortSignal.any([signal, AbortSignal.timeout(SIMULATION_TIMEOUT_MS)]);
}

/** Reuse the retained source and have the report reader admit the exact selected archive entry. */
export async function inspectSimulation(
  source: File | string,
  scope: SimulationScope,
  signal: AbortSignal,
): Promise<SimulationModel> {
  const active = operationSignal(signal);
  if (active.aborted) throw cancelled(active);
  if (scope.objects.length > MAX_SIMULATION_ELEMENTS)
    throw new Error("The selected model exceeds the browser simulation element limit.");
  const [exported, compiler] = await cancellable(
    Promise.all([
      exportSource(
        source,
        "sbml-source",
        scope.entry ?? undefined,
        scope.modelKind === "model" && scope.modelId === null ? undefined : scope.model,
        active,
        {
          maxContentSize: MAX_SIMULATION_SOURCE_BYTES,
          maxExpandedElements: MAX_SIMULATION_ELEMENTS,
        },
      ),
      library("compiler"),
    ]),
    active,
  );
  const reply = await request(
    {
      kind: "inspect",
      source: exported.content,
      objects: scope.objects,
      modelKind: scope.modelKind,
      compiler,
    },
    active,
  );
  if (reply.kind !== "inspection") throw new Error("The simulator did not return model metadata.");
  const { model, artifact } = reply.value;
  models.set(model, { model: structuredClone(model), artifact });
  return model;
}

/** Run one bounded CVODE time course in a disposable worker. Input changes are run-local. */
export async function runSimulation(
  model: SimulationModel,
  settings: SimulationSettings,
  overrides: Readonly<Record<string, number>>,
  signal: AbortSignal,
): Promise<SimulationResult> {
  const active = operationSignal(signal);
  if (active.aborted) throw cancelled(active);
  checkSettings(settings);
  const prepared = models.get(toRaw(model));
  if (!prepared) throw new Error("Prepare the selected SBML model before running a simulation.");
  const values = Object.entries(overrides);
  if (values.length > MAX_SIMULATION_CONTROLS)
    throw new Error("Too many simulation overrides were supplied.");
  const local = values.some(([id]) => id.startsWith("local:"));
  const [engine, mathlib, compiler] = await cancellable(
    Promise.all([library("engine"), library("mathlib"), local ? library("compiler") : undefined]),
    active,
  );
  const reply = await request(
    {
      kind: "run",
      model: prepared.model,
      artifact: local ? prepared.artifact : { ...prepared.artifact, xml: undefined },
      engine,
      mathlib,
      compiler,
      settings: { ...settings },
      overrides: values,
    },
    active,
  );
  if (reply.kind !== "result") throw new Error("The simulator did not return a time course.");
  return reply.value;
}
