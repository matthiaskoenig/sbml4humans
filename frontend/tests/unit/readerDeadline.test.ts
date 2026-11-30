import { afterEach, expect, it, vi } from "vitest";
import { readSource } from "@/parsing/reader";
const { dispose, source } = vi.hoisted(() => ({ dispose: vi.fn(), source: vi.fn() }));
vi.mock("@sbml4humans/core", () => ({
  createReader: vi.fn().mockImplementation(async () => ({ dispose, source })),
}));
vi.mock("@sbml4humans/core/wasm", () => ({ compileReader: vi.fn().mockResolvedValue({}) }));
vi.mock("@/parsing/wasm", () => ({ wasmBytes: vi.fn().mockResolvedValue(new Uint8Array()) }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
it("terminates a parser that does not answer before its deadline", async () => {
  vi.useFakeTimers();
  vi.spyOn(AbortSignal, "timeout").mockImplementation((milliseconds) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("Timeout", "TimeoutError")), milliseconds);
    return controller.signal;
  });
  source.mockReturnValue(new Promise(() => {}));
  const result = readSource("<sbml/>", new AbortController().signal);
  const failure = expect(result).rejects.toThrow("60 second limit");
  await vi.advanceTimersByTimeAsync(60_000);
  await failure;
  expect(dispose).toHaveBeenCalledTimes(1);
});
