/**
 * The validator is a wasm32 module whose memory may grow to 4 GiB. An address
 * above 2 GiB comes back from an exported function as a negative i32, so every
 * pointer and length is read unsigned.
 */
export function address(value: number): number {
  return value >>> 0;
}

/** The bytes of the last output of the validator. */
export function outputBytes(runtime: {
  HEAPU8: Uint8Array;
  _validation_output_ptr(): number;
  _validation_output_len(): number;
}): Uint8Array {
  const pointer = address(runtime._validation_output_ptr());
  return runtime.HEAPU8.subarray(pointer, pointer + address(runtime._validation_output_len()));
}
