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
      simulate(request: unknown): {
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
