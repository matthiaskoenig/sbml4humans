/* global CSS_FILES, ENTRY_FILE */
// Embedded by portable.mjs. Assets are compressed independently and become local Blob URLs.
const assetElement = document.getElementById("sbml4humans-assets");
const assets = JSON.parse(assetElement.textContent);
assetElement.textContent = "";
assetElement.remove();
const assetNames = Object.keys(assets);
const bytes = new Map();
async function inflate(name) {
  const compressed = Uint8Array.fromBase64(assets[name]);
  return new Uint8Array(
    await new Response(
      new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip")),
    ).arrayBuffer(),
  );
}
// Native libraries stay compressed until an explicit browser compiler request.
Object.defineProperty(globalThis, "__SBML4HUMANS_READ_WASM__", {
  configurable: true,
  writable: true,
  value: async (value) => {
    const prefix = "sbml4humans-asset:";
    if (!value.startsWith(prefix)) throw new Error("Invalid portable library URL.");
    const name = value.slice(prefix.length);
    if (!name.endsWith(".wasm") || !Object.hasOwn(assets, name))
      throw new Error("The embedded browser library is missing.");
    return inflate(name);
  },
});
for (const name of assetNames) {
  if (name.endsWith(".wasm")) continue;
  bytes.set(name, await inflate(name));
  delete assets[name];
}
const urls = new Map();
const visiting = new Set();
function mime(name) {
  return name.endsWith(".wasm")
    ? "application/wasm"
    : name.endsWith(".js")
      ? "text/javascript"
      : name.endsWith(".css")
        ? "text/css"
        : name.endsWith(".woff2")
          ? "font/woff2"
          : name.endsWith(".woff")
            ? "font/woff"
            : name.endsWith(".ttf")
              ? "font/ttf"
              : name.endsWith(".png")
                ? "image/png"
                : name.endsWith(".svg")
                  ? "image/svg+xml"
                  : "application/octet-stream";
}
function url(name) {
  if (name.endsWith(".wasm")) return "sbml4humans-asset:" + name;
  if (urls.has(name)) return urls.get(name);
  if (visiting.has(name)) throw new Error("Portable module cycle: " + name);
  visiting.add(name);
  let content = bytes.get(name);
  if (name.endsWith(".js") || name.endsWith(".css")) {
    let text = new TextDecoder().decode(content);
    for (const other of assetNames) {
      for (const prefix of ["", "./", "assets/", "./assets/", "/assets/"]) {
        for (const quote of ['"', "'", String.fromCharCode(96)]) {
          const token = quote + prefix + other + quote;
          if (text.includes(token)) text = text.replaceAll(token, JSON.stringify(url(other)));
        }
        const token = "url(" + prefix + other + ")";
        if (text.includes(token)) text = text.replaceAll(token, "url(" + url(other) + ")");
      }
    }
    content = text.replaceAll("import.meta.url", "location.href");
  }
  const result = URL.createObjectURL(new Blob([content], { type: mime(name) }));
  bytes.delete(name);
  urls.set(name, result);
  visiting.delete(name);
  return result;
}
for (const name of CSS_FILES) {
  const style = document.createElement("link");
  style.rel = "stylesheet";
  style.href = url(name);
  document.head.append(style);
}
await import(url(ENTRY_FILE));
