import { createReader, type Reader } from "@sbml4humans/core";
import { compileReader } from "@sbml4humans/core/wasm";

import workerUrl from "@sbml4humans-runtime/worker.mjs?worker&url";
import wasmUrl from "@sbml4humans-runtime/runtime/sbml4humans-core.wasm?url";
import type { ScopedModelMath } from "@/report/index";
import type { ReportResponse } from "@/api/types";

/** The browser source budget, passed explicitly to the shared source API. */
export const MAX_SOURCE_BYTES = 100 * 1024 * 1024;

/** Shared immutable compiled code; each load owns and disposes its worker and memory. */
let compiled: Promise<WebAssembly.Module> | undefined;

function module(): Promise<WebAssembly.Module> {
  if (compiled === undefined) {
    const pending = compileReader(wasmUrl).catch((error: unknown) => {
      if (compiled === pending) compiled = undefined;
      throw error;
    });
    compiled = pending;
  }
  return compiled;
}

function aborted(): DOMException {
  return new DOMException("The report was cancelled", "AbortError");
}

/** Cancel waiting even when byte reads or shared compilation cannot themselves be cancelled. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(aborted());
  return new Promise((resolve, reject) => {
    const cancel = () => reject(aborted());
    signal.addEventListener("abort", cancel, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}

async function withReader<T>(signal: AbortSignal, run: (reader: Reader) => Promise<T>): Promise<T> {
  const code = await abortable(module(), signal);
  if (signal.aborted) throw aborted();
  const creating = createReader({
    source: code,
    workerFactory: () =>
      new Worker(workerUrl, { type: import.meta.env.MODE === "portable" ? "classic" : "module" }),
  });
  // A worker which finishes startup after cancellation must also release its memory.
  const reader = await abortable(creating, signal).catch((error: unknown) => {
    void creating.then(
      (reader) => reader.dispose(),
      () => {},
    );
    throw error;
  });
  try {
    return await run(reader);
  } finally {
    reader.dispose();
  }
}

/** Build the complete report envelope locally; validation and exports retain their source. */
export async function readSource(
  input: File | string,
  signal: AbortSignal,
  location?: string,
): Promise<ReportResponse> {
  if (signal.aborted) throw aborted();
  if ((typeof input === "string" ? input.length : input.size) > MAX_SOURCE_BYTES) {
    throw new Error("The source is larger than the 100 MB browser limit.");
  }
  // Text stays immutable until the worker encodes it; large pastes do not block the UI.
  const bytes = typeof input === "string" ? input : await abortable(input.arrayBuffer(), signal);
  const options = {
    location: location ?? (typeof input === "string" ? "./model.xml" : `./${input.name}`),
    signal,
    transfer: true,
    limits: { maxContentSize: MAX_SOURCE_BYTES },
    includeExpansionPlan: true,
  };
  return withReader(signal, (reader) => reader.source(bytes, options));
}

/** Reuse the retained file/paste source without uploading it or retaining a large WASM heap. */
export async function readScopedMath(
  input: File | string,
  entry: string,
  model: string,
  signal: AbortSignal,
): Promise<ScopedModelMath> {
  if ((typeof input === "string" ? input.length : input.size) > MAX_SOURCE_BYTES)
    throw new Error("The source is larger than the 100 MB browser limit.");
  const bytes = typeof input === "string" ? input : await abortable(input.arrayBuffer(), signal);
  return withReader(signal, (reader) =>
    reader.scopedMath(bytes, {
      entry,
      model,
      location: typeof input === "string" ? "./model.xml" : `./${input.name}`,
      signal,
      transfer: true,
      includeExpansionPlan: true,
      limits: { maxContentSize: MAX_SOURCE_BYTES },
    }),
  );
}

export interface EquationExpansionOptions {
  section: "odes" | "reactions";
  start: number;
  count: number;
  inlineRates: boolean;
  inlineAssignments: boolean;
}

export interface ExpandedEquation {
  position: number;
  lines: string[] | null;
}

interface ExpansionReader {
  expandEquations(
    plan: string,
    options: EquationExpansionOptions & { signal: AbortSignal },
  ): Promise<ExpandedEquation[]>;
}

function supportsExpansion(reader: Reader): reader is Reader & ExpansionReader {
  return "expandEquations" in reader && typeof reader.expandEquations === "function";
}

/** Render a page from the report's expression trees in an isolated, cancellable worker. */
export function expandEquations(
  plan: string,
  options: EquationExpansionOptions,
  signal: AbortSignal,
): Promise<ExpandedEquation[]> {
  return withReader(signal, (reader) => {
    if (!supportsExpansion(reader)) throw new Error("This parser cannot expand equations.");
    return reader.expandEquations(plan, { ...options, signal });
  });
}

/** Generate a download locally with the same admitted source and canonical scope. */
export async function exportSource(
  input: File | string,
  format: string,
  entry?: string,
  model?: string,
  signal: AbortSignal = new AbortController().signal,
): Promise<{ filename: string; content: string }> {
  const bytes = typeof input === "string" ? input : await abortable(input.arrayBuffer(), signal);
  return withReader(signal, (reader) =>
    reader.export(bytes, {
      format,
      entry,
      model,
      signal,
      transfer: true,
      location: typeof input === "string" ? "./model.xml" : `./${input.name}`,
      limits: { maxContentSize: MAX_SOURCE_BYTES },
    }),
  );
}
