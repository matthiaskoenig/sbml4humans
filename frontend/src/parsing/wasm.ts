/** Portable assets have an explicit in-memory resolver; hosted builds fetch ordinary URLs. */
export async function wasmBytes(url: string): Promise<ArrayBuffer | Uint8Array<ArrayBuffer>> {
  performance.mark("sbml4humans:wasm:" + url.split("/").at(-1));
  if (url.startsWith("sbml4humans-asset:")) {
    if (!globalThis.__SBML4HUMANS_READ_WASM__)
      throw new Error("The embedded browser library is unavailable.");
    return globalThis.__SBML4HUMANS_READ_WASM__(url);
  }
  const response = await fetch(url, {
    signal: AbortSignal.timeout(30_000),
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  if (!response.ok) throw new Error("The browser library could not be loaded.");
  return response.arrayBuffer();
}
