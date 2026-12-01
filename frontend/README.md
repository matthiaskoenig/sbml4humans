# SBML4Humans frontend

The static Vue application for exploring SBML and CellML models. Rust/WASM workers process sources in the browser. Separate disposable workers provide libSBML validation and complete-model Antimony conversion. The application requires no Python API or server configuration.

The desktop workspace places Details on the left, Network above Tables in the center, and Equations on the right. Simulation appears below Details for supported ODE models, with automatic time courses, experimental table inputs and live values in Math and Code. Selection, search and optional filtering synchronize the panels. The Examples page groups public PBPK, tissue, BioModels and CellML models and opens checksum-verified release snapshots.

## Development

Use Node 26 LTS, as pinned in `.nvmrc`:

```bash
cd frontend
nvm install
nvm use
npm ci
npm run dev
```

Open <http://localhost:3456>. Dependency lifecycle scripts are disabled in `.npmrc`. Application builds use committed browser runtimes and require no compiler toolchain.

```bash
npm run typecheck
npm run lint
npm run test:unit -- --maxWorkers=4
npm run test:e2e -- --grep-invert @slow --workers=4
npm run build
npm run preview
npm run build:package
npm run types
```

Browser tests build their own static preview. `build:package` creates the standalone HTML template consumed by the zero-dependency Python package. TypeScript remains on version 6 until Vue tooling supports TypeScript 7.

Assets and documentation links follow the document URL, so the same build works at a project path or custom-domain root. Hash routes require no rewrite rules. See the [development guide](../docs/development.md), [domain cutover guide](../docs/github-pages-domain.md) and [report guide](../docs/report.md).

## Source layout

- `src/parsing/`: bounded downloads, source admission and disposable workers.
- `src/api/`: public metadata providers and static catalogs.
- `src/report/`: canonical identities, search, selection, graph projection and table helpers.
- `src/components/`: dashboard panels, equations, annotations and shared controls.
- `src/stores/`: report and example state.
- `vendor/` and `src/parsing/native/`: generated, pinned browser libraries. Never edit generated artifacts manually.
- `public/data/`: model catalog snapshots, source mirrors, checksums and attribution.
- `public/media/`: the simulation walkthrough, poster and captions, regenerated with the [demo recorder](../docs/development.md#simulation-demo). The landing video loads on play and is omitted from offline reports.
- `tests/unit/` and `tests/e2e/`: component tests and actual browser integration tests.

Vue, Pinia, Vue Router and Vite provide the application framework. Tailwind, Lucide and Floating UI provide styling and controls. KaTeX renders mathematics; DOMPurify sanitizes model notes. Keep the lockfile committed and preserve third-party notices.
