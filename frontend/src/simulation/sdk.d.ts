declare module "sbmlsim-core" {
  export function createRuntime(options: {
    engine: WebAssembly.Module;
    mathlib: WebAssembly.Module;
    maxMemoryPages: number;
    console: Pick<Console, "log" | "error">;
  }): Promise<{
    instantiate(
      wasm: Uint8Array<ArrayBuffer>,
      description: unknown,
    ): Promise<{
      /** `borrow` gives the values as a view of the engine's memory, valid until its next call. */
      simulate(
        request: unknown,
        options?: { borrow?: boolean },
      ): {
        columns: string[];
        nRows: number;
        values: Float64Array;
      };
    }>;
  }>;
}

declare module "sbmlsim-core/compile" {
  export function createCompiler(options: { compiler: WebAssembly.Module }): Promise<{
    compile(
      sbml: string,
      options: { parameterJacobian: boolean },
    ): { wasm: Uint8Array<ArrayBuffer>; description: unknown };
  }>;
}
