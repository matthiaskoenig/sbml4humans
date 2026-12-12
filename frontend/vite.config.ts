import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath, URL } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

import { glossaryBudget } from "./glossaryBudget.ts";
import { CHUNK_SIZE_LIMIT, PORTABLE_CHUNK_SIZE_LIMIT, chunkSizeLimit } from "./chunkSizeLimit.ts";

const root = fileURLToPath(new URL("./", import.meta.url));
const require = createRequire(import.meta.url);
/** Evaluate an unreleased parser without changing its reviewed pin or generated artifacts. */
const previewCore = process.env.SBML4HUMANS_CORE_PREVIEW;
const coreRoot = previewCore
  ? resolve(previewCore)
  : fileURLToPath(new URL("./vendor/sbml4humans-core", import.meta.url));

/** The `version` of the `package.json` at `path`. */
function manifestVersion(path: string): string {
  return (JSON.parse(readFileSync(path, "utf8")) as { version: string }).version;
}

/** The version the footer shows, the `version` of `package.json`, which follows the version of
 * the Python package. */
function version(): string {
  return manifestVersion(`${root}package.json`);
}

/** The commit the footer links: the one the build passes in `VITE_COMMIT`, otherwise the head of the repository. A source build which has
 * neither leaves it
 * empty and the footer shows the version alone. */
function commit(): string {
  const passed = process.env.VITE_COMMIT?.trim();
  if (passed) return passed;
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

export default defineConfig(({ mode, command }) => ({
  base: "./",
  // a chunk above `CHUNK_SIZE_LIMIT` fails every build, the one of the CI among them
  plugins: [
    vue(),
    tailwindcss(),
    chunkSizeLimit(mode === "portable" ? PORTABLE_CHUNK_SIZE_LIMIT : CHUNK_SIZE_LIMIT),
    glossaryBudget(mode === "portable"),
    {
      name: "sbml4humans:simulation-notices",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "licenses/sbmlsim-core-LICENSE.txt",
          source: readFileSync(resolve(require.resolve("sbmlsim-core/package.json"), "../LICENSE")),
        });
        this.emitFile({
          type: "asset",
          fileName: "licenses/sbmlsim-core-THIRD_PARTY.md",
          source: readFileSync(
            resolve(require.resolve("sbmlsim-core/runtime/engine.wasm"), "../THIRD_PARTY.md"),
          ),
        });
        this.emitFile({
          type: "asset",
          fileName: "licenses/xmldom-LICENSE.txt",
          source: readFileSync(
            resolve(require.resolve("@xmldom/xmldom/package.json"), "../LICENSE"),
          ),
        });
      },
    },
    {
      name: "sbml4humans:static-policy",
      transformIndexHtml() {
        return [
          {
            tag: "meta",
            attrs: {
              "http-equiv": "Content-Security-Policy",
              content: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' https:${command === "serve" ? " ws: wss:" : ""}; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'`,
            },
            injectTo: "head-prepend",
          },
        ];
      },
    },
  ],
  define: {
    __APP_VERSION__: JSON.stringify(version()),
    __APP_COMMIT__: JSON.stringify(commit()),
    // the releases of the libraries the footer says the application is built with: sbmlsim-core
    // as installed from npm, sbml4humans-core as vendored, or as previewed
    __SBMLSIM_CORE_VERSION__: JSON.stringify(
      manifestVersion(require.resolve("sbmlsim-core/package.json")),
    ),
    __SBML4HUMANS_CORE_VERSION__: JSON.stringify(manifestVersion(`${coreRoot}/package.json`)),
  },
  resolve: {
    alias: [
      { find: "@", replacement: fileURLToPath(new URL("./src", import.meta.url)) },
      { find: "@sbml4humans-runtime", replacement: coreRoot },
      ...[
        { find: /^@sbml4humans\/core$/, replacement: `${coreRoot}/index.mjs` },
        { find: /^@sbml4humans\/core\/wasm$/, replacement: `${coreRoot}/wasm.mjs` },
      ],
    ],
  },
  worker: { format: mode === "portable" ? "iife" : "es" },
  build: {
    chunkSizeWarningLimit: mode === "portable" ? PORTABLE_CHUNK_SIZE_LIMIT : CHUNK_SIZE_LIMIT,
    rolldownOptions: {
      output: {
        // KaTeX, which only the report page imports, is a chunk of its own: it changes with its
        // version alone, so a browser keeps it across releases, and the chunk of the report page
        // stays below `CHUNK_SIZE_LIMIT`
        codeSplitting: {
          groups: [
            { name: "katex", test: /node_modules[\\/]katex[\\/]/ },
            { name: "luma-core", test: /node_modules[\\/]@luma\.gl[\\/]core[\\/]/ },
            { name: "luma-engine", test: /node_modules[\\/]@luma\.gl[\\/]engine[\\/]/ },
            { name: "luma-shaders", test: /node_modules[\\/]@luma\.gl[\\/]shadertools[\\/]/ },
            { name: "luma-webgl", test: /node_modules[\\/]@luma\.gl[\\/]webgl[\\/]/ },
            { name: "cosmos-interaction", test: /node_modules[\\/]d3-[^\\/]+[\\/]/ },
          ],
        },
      },
    },
  },
  server: {
    port: 3456,
    host: "localhost",
    strictPort: true,
    fs: previewCore ? { allow: [root, coreRoot] } : undefined,
    // Browser-test builds must not reload the independent interactive explorer.
    watch: { ignored: ["**/dist-e2e/**", "**/dist-network/**", "**/test-results/**"] },
  },
  preview: { port: 3456, host: "localhost", strictPort: true },
}));
