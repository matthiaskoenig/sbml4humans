import createValidator from "./native/validator.mjs";

self.onmessage = async ({
  data,
}: MessageEvent<{ input: File | string; module: WebAssembly.Module }>) => {
  try {
    const runtime = await createValidator({
      instantiateWasm(imports, receive) {
        WebAssembly.instantiate(data.module, imports).then(receive);
        return {};
      },
    });
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    function input(bytes: Uint8Array): void {
      const pointer = runtime._validation_alloc(bytes.length);
      if (!pointer && bytes.length) throw new Error("Validation input exceeds available memory.");
      runtime.HEAPU8.set(bytes, pointer);
    }
    function output(status: number): unknown {
      const value = JSON.parse(
        decoder.decode(
          runtime.HEAPU8.subarray(
            runtime._validation_output_ptr(),
            runtime._validation_output_ptr() + runtime._validation_output_len(),
          ),
        ),
      ) as { message?: string };
      if (status) throw new Error(value.message ?? "Validation failed.");
      return value;
    }
    const source =
      typeof data.input === "string"
        ? encoder.encode(data.input)
        : new Uint8Array(await data.input.arrayBuffer());
    const options = encoder.encode(
      JSON.stringify({
        location: typeof data.input === "string" ? "./model.xml" : `./${data.input.name}`,
      }),
    );
    const bytes = new Uint8Array(options.length + source.length);
    bytes.set(options);
    bytes.set(source, options.length);
    input(bytes);
    const prepared = output(runtime._validation_prepare(options.length)) as { locations: string[] };
    for (const location of prepared.locations) {
      input(encoder.encode(location));
      const entry = output(runtime._validation_entry());
      self.postMessage({ type: "entry", location, entry });
    }
    self.postMessage({ type: "done" });
  } catch (error) {
    self.postMessage({
      type: "error",
      diagnostic: error instanceof Error ? error.message : "Validation worker failed",
      memory: error instanceof WebAssembly.RuntimeError && /memory|bounds/i.test(error.message),
    });
  }
};
