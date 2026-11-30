# Release security checks

The required `security` check audits the locked Python development tools, npm dependencies and the exact Rust Cargo lockfile. Runtime Python dependencies are empty. RustSec and OSV checks cover the pinned Rust and C++ sources, including libSBML, Expat, Antimony and SBMLNetwork. All workflow actions and source revisions are immutable pins.

The application is static. It has no application server, container images, certificate manager, upload store or source proxy. GitHub Pages provides HTTPS. Model admission and decompression limits run before parsing; validation and conversion run in disposable browser workers with time and memory budgets. External comp sources are confined to admitted archive members. URL imports obey browser CORS rules. Annotation lookups use public metadata services without transmitting the model.

The browser runtime check rebuilds the pinned WASM libraries and compares every shipped artifact against its recorded checksum. The pure report module must have no imports. Browser regression tests block application API calls, exercise source limits and cancellation, compare validation against independent native fixtures, and open Python-generated reports offline through `file://`.

Dependency scans also run weekly. A clean database result means no matching published advisory was returned; it does not replace upstream advisory review. Source pin updates require the same rebuild, parity and browser tests as ordinary changes.

Public model URL imports accept credential-free HTTPS DNS hostnames and refuse local names, literal IP addresses and redirects. A static browser cannot inspect DNS answers or pin the connected address, so this policy cannot guarantee that an arbitrary hostname resolves publicly. CORS and browser local-network restrictions remain additional boundaries. Local models use file selection. Metadata links admit only HTTP(S) without credentials. Standalone reports restrict connections to named public providers.

The report parser and graph preparation have 60-second deadlines. Every parser WASM heap is capped at 1 GiB. Portable payload inflation is bounded before constructing a model file. These limits reduce resource exhaustion; source buffers and the rendered JavaScript graph still consume memory outside the WASM heap. Large graphs retain bounded scopes and windowed tables.

The required browser runtime check covers generated artifacts. Release tags are immutable and their creation is restricted to administrators. Release jobs require matching Python/frontend versions, reviewed notes and ancestry in protected `develop`; the PyPI environment accepts semantic-version-shaped tags only. No human approval step is added to ordinary releases.
