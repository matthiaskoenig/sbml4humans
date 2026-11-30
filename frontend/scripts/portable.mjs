/** Build the same application as a standalone HTML report, including its workers and WASM. */
import { build } from "vite";
import { readFile, readdir, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import path from "node:path";
const root = fileURLToPath(new URL("../", import.meta.url));
await build({
  root,
  mode: "portable",
  base: "./",
  build: {
    outDir: "dist-portable",
    emptyOutDir: true,
    modulePreload: false,
    assetsInlineLimit: 0,
    cssCodeSplit: false,
    rolldownOptions: { output: { codeSplitting: false } },
  },
});
const directory = path.join(root, "dist-portable");
const assets = {};
for (const name of await readdir(path.join(directory, "assets"))) {
  const bytes = await readFile(path.join(directory, "assets", name));
  assets[name] = gzipSync(bytes, { level: 9, mtime: 0 }).toString("base64");
}
const index = await readFile(path.join(directory, "index.html"), "utf8");
const entry = /src="\.\/assets\/([^"/]+\.js)"/.exec(index)?.[1];
if (!entry) throw new Error("Portable application entry was not emitted.");
const css = Object.keys(assets).filter((name) => name.endsWith(".css"));
const loader = (await readFile(new URL("./portable-loader.mjs", import.meta.url), "utf8"))
  .replaceAll("\r\n", "\n")
  .replaceAll("CSS_FILES", JSON.stringify(css))
  .replaceAll("ENTRY_FILE", JSON.stringify(entry));
// Preserve distribution notices when an HTML report is copied without its Python package.
const notices = {};
const licenses = path.join(root, "public/licenses");
for (const name of (await readdir(licenses)).sort())
  notices[name] = await readFile(path.join(licenses, name), "utf8");
const lock = JSON.parse(await readFile(path.join(root, "package-lock.json"), "utf8"));
for (const [name, entry] of Object.entries(lock.packages)) {
  if (!name.startsWith("node_modules/") || entry.dev) continue;
  const directory = path.join(root, name);
  try {
    const metadata = JSON.parse(await readFile(path.join(directory, "package.json"), "utf8"));
    for (const file of (await readdir(directory))
      .filter((file) => /^(?:licen[cs]e|copying|notice|copyright)(?:[._-].*)?$/i.test(file))
      .sort()) {
      try {
        notices[`${metadata.name}@${metadata.version}/${file}`] = await readFile(
          path.join(directory, file),
          "utf8",
        );
      } catch {
        /* Some packages use a license directory. */
      }
    }
  } catch {
    /* Optional packages not installed on this platform are not bundled. */
  }
}
const noticeJson = JSON.stringify(notices).replaceAll("<", "\\u003c");
const loaderHash = createHash("sha256").update(loader).digest("base64");
const policy = `default-src 'none'; script-src blob: 'sha256-${loaderHash}' 'wasm-unsafe-eval'; style-src blob: 'unsafe-inline'; img-src blob: data: https://www.ebi.ac.uk; font-src blob: data:; connect-src blob: data: https://www.ebi.ac.uk https://rest.uniprot.org https://www.biomodels.org https://matthiaskoenig.github.io https://raw.githubusercontent.com; worker-src blob:; object-src 'none'; base-uri 'none'; form-action 'none'`;
const html = `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>SBML4Humans</title></head><body><div id="app"></div><script id="sbml4humans-source" type="application/json">__SBML4HUMANS_SOURCE__</script><script id="sbml4humans-licenses" type="application/json">${noticeJson}</script><script id="sbml4humans-assets" type="application/json">${JSON.stringify(assets)}</script><script type="module">${loader}</script></body></html>`;
const destination = path.resolve(root, "../python/sbml4humans/resources");
await mkdir(destination, { recursive: true });
await writeFile(path.join(destination, "portable.html"), html);
console.log(`Standalone template: ${Buffer.byteLength(html)} bytes`);
