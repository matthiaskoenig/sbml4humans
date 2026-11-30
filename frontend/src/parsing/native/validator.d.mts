interface Validator {
  HEAPU8: Uint8Array;
  _validation_alloc(length: number): number;
  _validation_prepare(length: number): number;
  _validation_entry(): number;
  _validation_rule(code: number): number;
  _validation_output_ptr(): number;
  _validation_output_len(): number;
}
export default function create(options: {
  instantiateWasm: (
    imports: WebAssembly.Imports,
    receive: (instance: WebAssembly.Instance) => void,
  ) => object;
}): Promise<Validator>;
