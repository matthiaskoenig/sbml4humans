# Python package

The package is a standard-library-only helper which writes and opens a standalone HTML report. Runtime dependencies stay empty. Do not add an HTTP service, local server lifecycle, native extension, SBML object model or semantic conversion code here.

`report` embeds original source bytes and the bundled browser application. `show` opens the resulting file URI. Loose comp companions are explicit, bounded and confined to the source directory, including resolved symlinks. Prefer OMEX archives. Never discover arbitrary neighboring files automatically. HTML payloads are inert JSON with compressed base64 data and escaped filenames; writes are atomic and private.

`frontend/scripts/portable.mjs` generates the HTML template before wheel/sdist builds. Do not edit that artifact manually. The build hook rejects an incomplete distribution and permits editable development installs without a generated template. Development schema and documentation code lives in `tools/`, outside the runtime package.

Run `uv run --project python pytest -q python/tests`, Ruff with `--config python/pyproject.toml`, and ty before opening a PR. Browser tests must also open an actual generated report through `file://` with offline networking. Publishing keeps the existing PyPI trusted publisher and produces a universal wheel.
