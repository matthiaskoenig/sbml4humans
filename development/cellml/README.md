# CellML input and Physiome examples

The shared Rust parser uses the CellML reader and converter from the released SBML2CellML 0.6.0 source, revision `12ce37abca2831eeb0568c6016bcd8c30d04d1c4`. Both browser WASM and native Python builds run this same converter before the existing SBML reader. No Python runtime dependency was added. Original checksums, source format, CellML version and conversion warnings are retained. Validation and exports use the admitted generated SBML.

CellML 1.0, 1.1 and 2.0 standalone files, pasted input, gzip and declared COMBINE entries are supported. Imports are explicitly refused before conversion, matching upstream's browser converter. This avoids silently reading arbitrary paths or fetching model dependencies. Unsupported mathematics fails conversion, and converter warnings remain visible. CellML RDF and sidecar metadata are not transferred by the released Rust converter; the UI help and input documentation explain this limitation.

## Pinned Physiome collection

`physiome-verification.json` records the 100 entries from SBML2CellML's `physiome/models.json`, their immutable source URLs, commits, original SHA-256 values, namespaces and actual results from the released Rust converter. All original hashes were checked again through the application's native report pipeline: 92 produced reports with no equation-generation errors; 91 contain equations. The Schmid 2006 source (exposure 10) has no generated equations and warns about six unset quantities. Eight other models were refused. Seven of the usable entries have converter warnings, which remain visible. Conversion success is not a claim of simulation equivalence or model validity.

Three missing cache entries were recovered from their immutable originals. Exposure 236 uses workspace `28f`; paths for 498 and 4c4 contain spaces and are escaped once in URLs. Five failures involve imported units, one has cyclic rates, one uses a misspelled unit dimension and one uses unsupported partial differentiation. Unavailable entries stay discoverable in a collapsed list with their reason.

Run `python3 scripts/sync_physiome_examples.py` to regenerate the frontend catalog from the reviewed evidence. The script validates pinned URLs and hashes and uses the frontend's installed formatter. The app links the original files instead of redistributing them. Each card links its Physiome exposure for authorship, citation and individual license information. Source and collection metadata remain independent of live release lookups and bundled example availability.

The shared source changes are reviewed in [sbml4humans-core PR 22](https://github.com/matthiaskoenig/sbml4humans-core/pull/22) and [sbmlsim-core PR 222](https://github.com/matthiaskoenig/sbmlsim-core/pull/222). Application artifacts record their exact public source revisions.
