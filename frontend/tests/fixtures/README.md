# Independent report fixtures

These JSON reports and validation results were captured from the released native implementation before the browser migration. They are independent regression oracles. Browser integration tests use the same original public model files from `frontend/public/data/models/`, but do not regenerate these expected results from the browser implementation under test.

UI-only tests may adapt copies of these reports and inject them at the worker boundary. Full integration tests run the real Rust, libSBML and Antimony WebAssembly workers and reject application API requests.

For a new fixture, record its original model and the independent tool version used to establish the expected behavior. Never overwrite the existing expected results merely to match new runtime output.
