# Equation expansion integration

These patches add bounded expansion of reaction rates in ODEs and assignment rules in reaction rates. The application requests an optional plan from report sources and renders visible equations in batches of at most 24 rows in the Rust WebAssembly worker. Continuous scrolling uses a bounded batch cache. Existing reports have no expansion plan and continue to display compact equations.

| Repository         | Parent revision                            | Local preview revision                     |
| ------------------ | ------------------------------------------ | ------------------------------------------ |
| `sbmlsim-core`     | `0ab8b628becc739b1a4117dd689ce6660be33732` | `ba2a27fd709d0447c80e62260e9e532ae2878256` |
| `sbml4humans-core` | `b0c2d3fc16e7b9853337d415eaae6ba259c34d6b` | `01f3056fac0ce966bd24589e0021f2ba7c371b21` |

Apply each patch to its corresponding checkout at the parent revision. Publish the `sbmlsim-core` change first. Update the `sbmlsim-core` revision used by the model, reader, and report crates in `sbml4humans-core` to the published commit, then refresh its Cargo lockfile with Cargo.

Add the optional field to `OdeSystem` in the application model when preparing the new parser pin.

```python
expansion_plan: str | None = Field(
    default=None,
    description="A bounded expansion plan for the linked equations, null if it exceeds the size limit.",
)
```

Generate the matching application contract and copy it to the core checkout.

```sh
(cd backend && uv run python -m sbml4humans.schema)
(cd frontend && npm run types)
python3 /path/to/sbml4humans-core/scripts/sync_contract.py "$PWD"
```

Publish the core change with the matching contract. Set the application `parser-source.json` revision to the published core commit and use a clean checkout at that commit for the official builds.

```sh
python3 scripts/build_parser.py --source /path/to/sbml4humans-core --wasm
python3 scripts/build_parser.py --source /path/to/sbml4humans-core --wheel-out /path/to/wheels
python3 scripts/build_parser.py --check
```

The local preview builds its generated contract, core pin, browser package and native wheel in an isolated application copy. Set `SBML4HUMANS_CORE_PREVIEW` to that copy's `frontend/vendor/sbml4humans-core` directory when starting the main frontend to keep source changes live. Run the matching backend from the evaluation copy with its separately installed private runtime. The normal application pin remains published and verifies against the normal vendored SDK.

Run the browser tests against the preview while it is running. The default address is `http://127.0.0.1:3456`. Set `EXPANSION_PREVIEW_URL` to test another address.

```sh
cd frontend
npm run test:expansion
```
