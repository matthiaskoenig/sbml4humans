// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("the shipped parser refuses growth beyond its 1 GiB heap ceiling", async () => {
  const bytes = readFileSync("vendor/sbml4humans-core/runtime/sbml4humans-core.wasm");
  const { instance } = await WebAssembly.instantiate(bytes);
  const memory = instance.exports.memory as WebAssembly.Memory;
  const original = memory.buffer.byteLength;
  expect(() => memory.grow(16385)).toThrow(RangeError);
  expect(memory.buffer.byteLength).toBe(original);
});
