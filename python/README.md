# SBML4Humans

Create portable, interactive reports of SBML and CellML models. The package has no runtime dependencies and starts no server. Its bundled browser application builds the report, validates with libSBML and exports equations or complete-model Antimony locally.

```bash
pip install sbml4humans
sbml4humans model.omex --output report.html
```

```python
from sbml4humans import report, show

report("model.xml", "report.html")
show("model.omex")
```

The HTML contains the application, workers, WASM and original source. It opens directly through `file://` and supports offline exploration, validation and model exports. Supported ODE models also simulate offline with experimental table inputs, time-course playback and linked equation values. Experimental inputs do not modify the embedded source. External annotation descriptions require an internet connection. Anyone with the HTML file can read its embedded model.

Supports SBML, CellML, gzip and COMBINE archives up to the browser source limits. Prefer OMEX for comp dependencies, or explicitly pass companion files with `report(..., companions=[...])`.

[Application](https://matthiaskoenig.github.io/sbml4humans/) | [Documentation](https://matthiaskoenig.github.io/sbml4humans/docs/) | [Repository](https://github.com/matthiaskoenig/sbml4humans)
