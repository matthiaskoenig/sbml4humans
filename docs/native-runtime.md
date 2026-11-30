# Browser runtimes

SBML4Humans runs its model processing in browser workers. The Python package embeds this same application in portable HTML; it has no native extension or runtime dependency on Python SBML libraries.

The pure Rust report module supports SBML, CellML conversion, archive admission, canonical graph identities, units and model equations. Its WASM has no host imports. A separate Emscripten module reuses the shared Rust/libSBML validation session and exact rule tables. Another module provides complete-model libAntimony conversion.

All sources are pinned in [parser-source.json](https://github.com/matthiaskoenig/sbml4humans/blob/develop/parser-source.json) and [browser-source.json](https://github.com/matthiaskoenig/sbml4humans/blob/develop/browser-source.json). Generated artifact manifests record checksums. CI rebuilds the modules and compares the shipped files, audits the dependency graph and checks validation against independent native results.

Normal installation needs Python 3.12 or newer and a modern browser with WebAssembly, workers and streaming decompression. Source builds of the browser libraries additionally need the pinned Rust and Emscripten toolchains, CMake and a C++ compiler. The [development guide](development.md#browser-runtimes) gives the commands. Third-party license notices accompany the static assets and Python distribution.
