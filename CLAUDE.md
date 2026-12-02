# SBML4Humans

SBML4Humans is a static Vue application with browser Rust/WASM model processing. There is no hosted Python API, Docker deployment, reverse proxy or application-managed certificate setup. GitHub Pages serves the application and documentation. The Python package only writes and opens standalone HTML reports.

## Architecture

- `frontend/` contains the dashboard, bounded source loaders, annotation providers, disposable workers and generated runtime assets. Read `frontend/CLAUDE.md` before frontend changes.
- `python/` contains the standard-library-only `report` and `show` helpers. Read `python/CLAUDE.md` before package changes. Runtime dependencies stay empty.
- `tools/` contains development-only Pydantic contracts, schema/glossary generators and release notes. Read `glossary/CLAUDE.md` before changing UI names, glossary, schemas or validation rule documentation.
- `parser-source.json` pins the pure Rust report pipeline. `browser-source.json` pins Emscripten, libSBML, Expat, Antimony and SBMLNetwork. Generators record artifact provenance. Never edit generated runtime files by hand.

All sources use the same report, canonical key and equation generator implementation. Separate browser modules reuse full libSBML validation and complete-model Antimony conversion. Model files stay in the tab; validation and exports reuse exactly those retained bytes. External comp references are confined to admitted documents. CellML conversion uses the released sbml2cellml Rust converter and retains its provenance and warnings.

## Commands

```bash
cd frontend
npm ci
npm run dev
npm run typecheck
npm run lint
npm run test:unit -- --maxWorkers=4
npm run test:e2e
npm run build
npm run build:package
```

The dev server runs at `http://localhost:3456` and needs no API. Browser tests build and serve the static app themselves. The complete example walk remains `@slow` and runs separately. Never exceed four browser/unit workers on the shared machine. Browser tests run one worker for every two cpus the process may use, four at most (`playwright.config.ts`); do not pass `--workers` above that, a page with a report keeps several cpus busy and more workers make the tests flaky. They run without retries, also on CI: a flaky test fails.

From the repository root:

```bash
uv sync --project python --locked
uv run --project python python -m pytest -q python/tests tests
uv run --project python ruff check --config python/pyproject.toml python tools scripts tests
uv run --project python ruff format --check --config python/pyproject.toml python tools scripts tests
uv run --project python ty check --project python
uv run --project python ty check --project . --python python/.venv tools scripts
uv run --project python python -m tools.schema
uv run --project python python -m tools.glossary
uv run --project python python -m tools.releasenotes --check
uv run --project python python -m tools.site
python3 scripts/build_parser.py --check
python3 scripts/build_browser.py --check
node scripts/export_validation_rules.mjs --check
python3 -m tools.refresh_catalog
```

Use `npm run types` after regenerating schema. Glossary TOML is the single source of UI names and explanations. Validation rule text comes from the pinned browser libSBML table, never handwritten text. Generated files are checked in and verified, including `SOURCE.json` and `browser-artifacts.json`.

## Tests and limits

A bug fix starts with an end-to-end reproduction. Keep independent native report/validation fixtures as regression oracles. Real integration tests block all application API calls and exercise actual WASM, URL CORS behavior, comp scopes, code exports and offline `file://` reports. UI-only fixture tests may replace worker results. Do not restore a fake API to keep old tests passing.

Source size and decompression limits apply before parsing. Worker cancellation releases native/WASM heaps. Validation preserves completed entry results when a later entry reaches its time or memory budget. Do not remove validation or complete-model Antimony as a shortcut. Keep graph, table, math and inspector selection styles and canonical identities consistent.

## Releases and deployment

`develop` takes changes through pull requests with required `test`, `schema`, `frontend`, `e2e`, `ruff`, `ty`, `docs` `security` and `browser runtime` checks. The browser runtime check rebuilds pinned source and verifies shipped bytes. `main` tracks the latest release and is fast-forwarded by the release workflow only.

Write `release-notes/<version>.md` before running `uv run bump-my-version bump [major|minor|patch]` from `python/`. Never edit versions or generated changelogs manually. Merge the version commit through a PR, then create the unprefixed tag on the merged `develop` commit. PyPI trusted publishing remains unchanged. The release wheel is universal and embeds the complete standalone browser application.

Builds use relative asset paths and runtime documentation URLs for both project-path and domain-root hosting. `actions/configure-pages` supplies the canonical documentation URL. Hash routes need no server rewrite rules. Documentation lives under `docs/`. Default-branch builds refresh public research model releases, mirror licensed assets and retain checksums and attribution. Tagged builds use their committed snapshot.

## Conventions

Use Node 26 LTS, Python 3.12 or newer and the pinned Rust/Emscripten toolchains for runtime rebuilds. Keep locks committed. Runtime browser libraries must use permissive licenses compatible with the project; do not add commercial PrimeVue/PrimeIcons packages. Preserve third-party notices in the site, Python distributions and standalone reports. Never add agent attribution. Markdown paragraphs have no hard line wraps. Use a plain dash, never an em dash.
