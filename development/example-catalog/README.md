# Model repository catalog

The BioModels category searches and pages through the complete curated ODE snapshot independently of the bundled examples. Its original SBML files are mirrored locally, so browsing, previews and model opening do not depend on BioModels CORS or availability. Other curation statuses and modelling approaches use the live BioModels service. Records without a local mirror remain listed with their BioModels link.

Run `python3 -m scripts.sync_biomodels` to regenerate the catalog and compressed mirrors. `biomodels-source.json` pins the reviewed source manifest and its checksum; update that pin before adopting newer model revisions. `--cache` can reuse a directory of original model files after checking their pinned SHA256 values. `python3 -m tools.refresh_catalog` verifies both the bundled assets and the full BioModels snapshot. The `.bin` suffix prevents static hosts from decompressing gzip data before its checksum is checked.

Bundle an additional curated ODE example with `python3 -m tools.refresh_catalog --add-biomodel BIOMD0000000206`. The importer checks the BioModels identity, curation status, modelling approach, original file checksum and CC0 license, then records the unchanged SBML bytes and source attribution. Bundled examples remain available when BioModels is unavailable.

Register public `*-model` repositories in [`frontend/public/data/repositories.json`](../../frontend/public/data/repositories.json). A new entry needs only its URL and the `pbpk` or `tissue` category:

```json
{
  "repository": "https://github.com/owner/example-model",
  "category": "pbpk"
}
```

Run `python3 -m tools.refresh_catalog --update` after `npm ci` in `frontend/`. The generator fills the default ID, title, release and package evidence. Override `title`, `summary` and `website` to give useful scientific context. Set `modelPath` for older repositories which keep a released `.omex`, `.xml` or `.sbml` file in the Git tag instead of uploading an OMEX release asset.

Refresh uses each repository's latest stable release, prefers uploaded OMEX assets, checks GitHub digests when supplied, verifies the model redistribution license, and stages every bounded download before changing public files. Tagged files resolve to immutable commit URLs. The shared WASM reader determines package filters. Models must be licensed under CC BY-SA 4.0 or MIT, with that license stated in the Models line of the release README; each mirror records the URL of its license. Review any other license before adding it to `MODEL_LICENSES` in `tools/refresh_catalog.py`.

GitHub Pages builds refresh the catalog daily and on default-branch builds. Tagged application releases use the committed snapshot. No browser token, API proxy or runtime GitHub release lookup is needed. Cards open exact mirrored model bytes and retain links to their source repository, release and paper. `packages: []` means verified Core-only; `packages: null` means unverified.

`python3 -m tools.refresh_catalog` verifies every committed model checksum and release mapping without network access. Older immutable mirrors remain usable for bookmarked releases. The historical [package evidence](package-evidence.json) records the original native-reader measurements; the current catalogs record SHA256 checksums and derive packages with the pinned browser reader.
