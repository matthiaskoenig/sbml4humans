export interface SimulationObject {
  id: string;
  pk: string;
  name?: string | null;
  type: "species" | "reaction" | "parameter" | "compartment" | "localParameter";
  reactionId?: string;
}

export interface SimulationScope {
  entry: string | null;
  model: string;
  modelId?: string | null;
  modelKind?: "model" | "modelDefinition";
  objects: readonly SimulationObject[];
}

export interface SimulationControl {
  id: string;
  /** Native selection in the quantity used by SBML expressions, if different from the input. */
  symbolId?: string;
  pk?: string;
  label: string;
  kind: "parameter" | "initial";
  value: number | null;
  editable: boolean;
  unit?: string;
  reason?: string;
}

export interface SimulationSeries {
  id: string;
  pk?: string;
  label: string;
  kind: "state" | "reaction" | "computed";
  unit?: string;
}

export interface SimulationModel {
  controls: SimulationControl[];
  series: SimulationSeries[];
  timeUnit?: string;
  compileMs: number;
  omittedControls: number;
  omittedSeries: number;
  /** The draws of distrib, present when the model draws initial values: the seed every run
   * draws with and the authored elements whose initial values are drawn. */
  draws?: { seed: number; pks: string[] };
}

export interface SimulationSettings {
  start: number;
  end: number;
}

export interface SimulationResult {
  time: Float64Array<ArrayBuffer>;
  series: (SimulationSeries & { values: Float64Array<ArrayBuffer> })[];
  /** Finite time-zero values keyed by exact native selection or local control ID. */
  initialValues?: [controlId: string, value: number][];
  compileMs: number;
  simulationMs: number;
}

export interface SimulationScanRun {
  value: number;
  result: SimulationResult;
  wallMs: number;
}
