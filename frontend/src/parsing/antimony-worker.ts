import createAntimony from "./native/antimony.mjs";

interface Bundle {
  location: string;
  modelId: string | null;
  documents: { location: string; xml: string }[];
}
self.onmessage = async ({ data }: MessageEvent<{ bundle: string; module: WebAssembly.Module }>) => {
  try {
    const bundle = JSON.parse(data.bundle) as Bundle;
    const runtime = await createAntimony({
      instantiateWasm(imports, receive) {
        WebAssembly.instantiate(data.module, imports).then(receive);
        return {};
      },
    });
    const call = (
      name: string,
      result: string | null,
      types: string[] = [],
      args: unknown[] = [],
    ) => runtime.ccall(name, result, types, args);
    runtime.FS.mkdir("/sources");
    for (const document of bundle.documents) {
      // The admitted bundle is Unicode. libSBML's file reader requires an explicit
      // UTF-8 declaration, including for otherwise valid declaration-free XML.
      const xml = document.xml.replace(/^\uFEFF/, "").replace(/^<\?xml\s[^?]*\?>\s*/, "");
      runtime.FS.writeFile(document.location, `<?xml version="1.0" encoding="UTF-8"?>\n${xml}`);
    }
    try {
      call("clearPreviousLoads", null);
      if (Number(call("loadSBMLFile", "number", ["string"], [bundle.location])) < 0)
        throw new Error(
          `Antimony could not convert this model. ${String(call("getLastError", "string") ?? "").trim()}`,
        );
      const warnings = [String(call("getWarnings", "string") ?? "")];
      const model = bundle.modelId;
      if (model) {
        const count = Number(call("getNumModules", "number"));
        const names = Array.from({ length: count }, (_, i) =>
          call("getNthModuleName", "string", ["number"], [i]),
        );
        if (!names.includes(model))
          throw new Error("Antimony cannot identify the selected model definition.");
        const scoped = call("getCompSBMLString", "string", ["string"], [model]);
        if (!scoped || !call("s4h_check_scope", "number", ["string", "string"], [scoped, model]))
          throw new Error(
            "Antimony did not preserve the selected model identity and admitted sources.",
          );
        call("clearPreviousLoads", null);
        if (Number(call("loadSBMLString", "number", ["string"], [scoped])) < 0)
          throw new Error(
            `Antimony could not convert the selected model definition. ${String(call("getLastError", "string") ?? "").trim()}`,
          );
      }
      let content = call("getAntimonyString", "string", ["number"], [0]) as string;
      if (!content) throw new Error("Antimony produced no model.");
      warnings.push(String(call("getWarnings", "string") ?? ""));
      const warning = [...new Set(warnings.filter(Boolean))].join("\n").trim();
      if (warning)
        content = `// Antimony conversion warnings:\n${warning
          .split("\n")
          .map((line) => `// ${line}`)
          .join("\n")}\n\n${content}`;
      self.postMessage({ content });
    } finally {
      call("clearPreviousLoads", null);
      call("freeAll", null);
    }
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : "Antimony conversion failed.",
    });
  }
};
