import type {
  SimulationModel,
  SimulationObject,
  SimulationResult,
  SimulationScope,
  SimulationSettings,
} from "./types";

// Small oscillatory systems need many adaptive steps while using little output memory.
// MAX_SIMULATION_VALUES independently bounds the combined time and series data to 32 MB.
export const MAX_SIMULATION_ROWS = 100_001;
export const MAX_SIMULATION_VALUES = 4_000_000;
export const MAX_SIMULATION_SERIES = 200;
export const MAX_SIMULATION_CONTROLS = 500;
/** UTF-8 bytes of the selected SBML document, independent of its archive's total size. */
export const MAX_SIMULATION_SOURCE_BYTES = 32 * 1024 * 1024;
export const MAX_SIMULATION_ELEMENTS = 10_000;
export const MAX_SIMULATION_MODEL_BYTES = 8 * 1024 * 1024;
export const SIMULATION_TIMEOUT_MS = 45_000;
/** The seed of the draws of distrib: every run of a model draws the same initial values. */
export const DRAW_SEED = 0;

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
  /** The draws of distrib in initial assignments, absent when there are none. */
  draws?: string[];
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

export function checkSettings({ start, end }: SimulationSettings): void {
  if (!Number.isFinite(start) || start < 0 || !Number.isFinite(end) || end <= start)
    throw new Error("Enter finite times with a nonnegative start and an end later than the start.");
}
