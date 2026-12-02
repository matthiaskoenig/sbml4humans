// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";

const exportSource = vi.fn();
const wasmBytes = vi.fn();
const compile = vi.spyOn(WebAssembly, "compile");
const workers: FakeWorker[] = [];

class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  terminated = false;
  constructor() {
    workers.push(this);
  }
  postMessage(): void {
    queueMicrotask(() => this.onmessage?.({ data: { content: "model *m()" } }));
  }
  terminate(): void {
    this.terminated = true;
  }
}

vi.mock("@/parsing/reader", () => ({ exportSource }));
vi.mock("@/parsing/wasm", () => ({ wasmBytes }));
vi.mock("@/parsing/native/antimony.wasm?url", () => ({ default: "antimony.wasm" }));
vi.mock("@/parsing/native/sbml4humans_validation.wasm?url", () => ({ default: "v.wasm" }));
vi.mock("@/parsing/antimony-worker?worker", () => ({ default: FakeWorker }));

beforeEach(() => {
  vi.resetModules();
  exportSource.mockReset();
  wasmBytes.mockReset();
  compile.mockReset();
  workers.length = 0;
});

it("exports, loads the worker and compiles the library at the same time", async () => {
  let releaseExport!: () => void;
  exportSource.mockReturnValue(
    new Promise((resolve) => {
      releaseExport = () => resolve({ filename: "m.ant", content: "{}" });
    }),
  );
  wasmBytes.mockResolvedValue(new Uint8Array());
  compile.mockResolvedValue({} as WebAssembly.Module);
  const { antimonySource } = await import("@/parsing/services");
  const result = antimonySource("<sbml/>");
  await vi.waitFor(() => expect(compile).toHaveBeenCalledTimes(1));
  expect(workers).toHaveLength(0);
  releaseExport();
  await expect(result).resolves.toEqual({ filename: "m.ant", content: "model *m()" });
});

it("compiles the library once per page and gives every conversion its own worker", async () => {
  exportSource.mockResolvedValue({ filename: "m.ant", content: "{}" });
  wasmBytes.mockResolvedValue(new Uint8Array());
  compile.mockResolvedValue({} as WebAssembly.Module);
  const { antimonySource } = await import("@/parsing/services");
  await antimonySource("<sbml/>");
  await antimonySource("<sbml/>");
  expect(compile).toHaveBeenCalledTimes(1);
  expect(workers).toHaveLength(2);
  expect(workers.every((worker) => worker.terminated)).toBe(true);
});

it("terminates the worker of a cancelled conversion", async () => {
  exportSource.mockResolvedValue({ filename: "m.ant", content: "{}" });
  wasmBytes.mockResolvedValue(new Uint8Array());
  compile.mockResolvedValue({} as WebAssembly.Module);
  const { antimonySource } = await import("@/parsing/services");
  const controller = new AbortController();
  controller.abort();
  await expect(antimonySource("<sbml/>", undefined, undefined, controller.signal)).rejects.toThrow(
    /cancelled/,
  );
  expect(workers.every((worker) => worker.terminated)).toBe(true);
});
