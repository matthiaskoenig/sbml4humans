// @vitest-environment node
import { expect, it } from "vitest";
import { address, outputBytes } from "../../src/parsing/validation-memory";

const GIB = 1 << 30;

it("a 4 GiB wasm32 memory grows and keeps an output above 2 GiB readable", () => {
  const memory = new WebAssembly.Memory({ initial: 1, maximum: 65536 });
  memory.grow(65535);
  expect(memory.buffer.byteLength).toBe(4 * GIB);
  const heap = new Uint8Array(memory.buffer);
  const text = new TextEncoder().encode('{"id":"high"}');
  const pointer = 3 * GIB;
  heap.set(text, pointer);
  const runtime = {
    HEAPU8: heap,
    // the i32 an exported wasm function returns for an address at or above 2^31
    _validation_output_ptr: () => pointer | 0,
    _validation_output_len: () => text.length,
  };
  expect(runtime._validation_output_ptr()).toBeLessThan(0);
  expect(address(runtime._validation_output_ptr())).toBe(pointer);
  expect(new TextDecoder().decode(outputBytes(runtime))).toBe('{"id":"high"}');
});
