# Model repository catalog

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
