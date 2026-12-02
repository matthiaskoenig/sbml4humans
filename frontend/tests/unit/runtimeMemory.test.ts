// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const PAGES_4_GIB = 65536;

it("the shipped parser may grow to 4 GiB and refuses growth beyond it", async () => {
  const bytes = readFileSync("vendor/sbml4humans-core/runtime/sbml4humans-core.wasm");
  const { instance } = await WebAssembly.instantiate(bytes);
  const memory = instance.exports.memory as WebAssembly.Memory;
  const original = memory.buffer.byteLength;
  expect(() => memory.grow(PAGES_4_GIB)).toThrow(RangeError);
  expect(memory.buffer.byteLength).toBe(original);
  memory.grow(PAGES_4_GIB - original / 65536);
  expect(memory.buffer.byteLength).toBe(PAGES_4_GIB * 65536);
});
