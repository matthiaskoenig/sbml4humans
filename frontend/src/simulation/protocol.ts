import type {
  SimulationModel,
  SimulationObject,
  SimulationResult,
  SimulationScope,
  SimulationSettings,
} from "./types";

export const MAX_SIMULATION_POINTS = 1001;
export const MAX_SIMULATION_SERIES = 200;
export const MAX_SIMULATION_CONTROLS = 500;
export const MAX_SIMULATION_SOURCE_BYTES = 12 * 1024 * 1024;
export const MAX_SIMULATION_ELEMENTS = 10_000;
export const MAX_SIMULATION_MODEL_BYTES = 8 * 1024 * 1024;
export const SIMULATION_TIMEOUT_MS = 45_000;

export interface CompiledEntity {
  id: string;
  settable: boolean;
  kind:
    | "compartment"
    | "parameter"
    | "species_reference"
    | { species: { has_only_substance_units: boolean } };
}

/** The fields used from the SDK's model/2 description. */
export interface Description {
  contract: "model/2";
  id: string;
  states: CompiledEntity[];
  parameters: CompiledEntity[];
  selections: { id: string }[];
  units: Record<string, string>;
  time_unit?: string;
  n_algebraic?: number;
  initial_assignments?: string[];
}

export interface LocalValue {
  id: string;
  reactionId: string;
  value: number;
}

export interface Artifact {
  wasm: Uint8Array<ArrayBuffer>;
  description: Description;
  xml?: string;
  localTargets: [control: string, reaction: string, parameter: string][];
}

export interface Inspection {
  model: SimulationModel;
  artifact: Artifact;
}

export type WorkerRequest =
  | {
      kind: "inspect";
      source: string;
      objects: readonly SimulationObject[];
      modelKind?: SimulationScope["modelKind"];
      compiler: WebAssembly.Module;
    }
  | {
      kind: "run";
      model: SimulationModel;
      artifact: Artifact;
      compiler?: WebAssembly.Module;
      engine: WebAssembly.Module;
      mathlib: WebAssembly.Module;
      settings: SimulationSettings;
      overrides: [string, number][];
    };

export type WorkerResponse =
  | { kind: "inspection"; value: Inspection }
  | { kind: "result"; value: SimulationResult }
  | { kind: "error"; message: string };

export function checkSettings({ start, end, points }: SimulationSettings): void {
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    !Number.isFinite(end - start) ||
    end <= start
  )
    throw new Error("Enter finite times with the end later than the start.");
  if (!Number.isInteger(points) || points < 2 || points > MAX_SIMULATION_POINTS)
    throw new Error(`Enter between 2 and ${MAX_SIMULATION_POINTS} output points.`);
  const step = (end - start) / (points - 1);
  if (start + step <= start || end - step >= end)
    throw new Error("The time range is too small for this many output points.");
}
