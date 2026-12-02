import type { EntryValidation, ValidationResponse } from "@/api/types";
import { wasmBytes } from "./wasm";
import { exportSource } from "./reader";

/** Native libraries are loaded only when requested, inside disposable bounded workers. */
const TIMEOUT = 60_000;

const compiled = new Map<string, Promise<WebAssembly.Module>>();
async function nativeModule(kind: "validator" | "antimony"): Promise<WebAssembly.Module> {
  let module = compiled.get(kind);
  if (!module) {
    module = (async () => {
      const { default: url } =
        kind === "validator"
          ? await import("./native/sbml4humans_validation.wasm?url")
          : await import("./native/antimony.wasm?url");
      return WebAssembly.compile(await wasmBytes(url));
    })();
    compiled.set(kind, module);
    void module.catch(() => {
      if (compiled.get(kind) === module) compiled.delete(kind);
    });
  }
  return module;
}

export async function validateSource(
  input: File | string,
  signal: AbortSignal,
): Promise<ValidationResponse> {
  const { default: ValidatorWorker } = await import("./validation-worker?worker");
  const module = await nativeModule("validator");
  const worker = new ValidatorWorker();
  const entries: Record<string, EntryValidation> = {};
  return new Promise((resolve, reject) => {
    const finish = (error?: unknown, skipped: ValidationResponse["skipped"] = null) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      worker.terminate();
      if (error) reject(error);
      else resolve({ entries, skipped });
    };
    const cancel = () => finish(new DOMException("Validation cancelled", "AbortError"));
    const timer = setTimeout(() => finish(undefined, "timeout"), TIMEOUT);
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) {
      cancel();
      return;
    }
    worker.onmessage = ({ data }) => {
      if (data.type === "entry") entries[data.location as string] = data.entry as EntryValidation;
      else if (data.type === "done") finish();
      else if (data.type === "error") finish(undefined, data.memory ? "memory" : "crashed");
    };
    worker.onerror = () => finish(undefined, "crashed");
    worker.postMessage({ input, module });
  });
}

export async function antimonySource(
  input: File | string,
  entry?: string,
  model?: string,
  signal: AbortSignal = new AbortController().signal,
): Promise<{ filename: string; content: string }> {
  // The three costs of a conversion do not depend on each other: the reader exports the source
  // while the worker chunk loads and the Antimony library compiles (once per page, see
  // `nativeModule`). Awaiting them one after the other made them add up.
  const [bundle, { default: AntimonyWorker }, module] = await Promise.all([
    exportSource(input, "browser-source", entry, model, signal),
    import("./antimony-worker?worker"),
    nativeModule("antimony"),
  ]);
  const worker = new AntimonyWorker();
  return new Promise((resolve, reject) => {
    const finish = (error?: unknown, content?: string) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      worker.terminate();
      if (error) reject(error);
      else resolve({ filename: bundle.filename, content: content! });
    };
    const cancel = () => finish(new DOMException("Export cancelled", "AbortError"));
    const timer = setTimeout(
      () => finish(new Error("Antimony conversion exceeded its 60 second limit.")),
      TIMEOUT,
    );
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) {
      cancel();
      return;
    }
    worker.onerror = () => finish(new Error("The Antimony worker could not convert this model."));
    worker.onmessage = ({ data }) =>
      data.error
        ? finish(new Error(data.error as string))
        : finish(undefined, data.content as string);
    worker.postMessage({ bundle: bundle.content, module });
  });
}
