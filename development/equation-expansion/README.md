# Equation expansion integration

The normal application pin includes bounded expansion of reaction rates in ODEs and assignment rules in reaction rates. The implementation is published in [sbmlsim-core#187](https://github.com/matthiaskoenig/sbmlsim-core/pull/187) and [sbml4humans-core#21](https://github.com/matthiaskoenig/sbml4humans-core/pull/21).

The application requests an optional plan from report sources and renders visible equations in batches of at most 24 rows in the Rust WebAssembly worker. Continuous scrolling uses a bounded batch cache. Models without an expansion plan display compact equations. The SDK, native manifest and schema are generated together from the revision in `parser-source.json`.

Expansion regressions are part of the regular browser suite. To run only those cases against the local application on port 3456:

```sh
cd frontend
npm run test:expansion
```

Set `EXPANSION_BASE_URL` to test another address. For future parser work, `SBML4HUMANS_CORE_PREVIEW` can select a separately generated SDK for local evaluation; preview bundles must include the matching SDK, worker and WASM. Release builds use the normal published pin without that override. See [development](../../docs/development.md) for the official generation and verification workflow.
