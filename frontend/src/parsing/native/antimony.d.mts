interface Antimony {
  ccall(name: string, result: string | null, types: string[], args: unknown[]): unknown;
  FS: { mkdir(path: string): void; writeFile(path: string, content: string): void };
}
export default function create(options: {
  instantiateWasm: (
    imports: WebAssembly.Imports,
    receive: (instance: WebAssembly.Instance) => void,
  ) => object;
}): Promise<Antimony>;
