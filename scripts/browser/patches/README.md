# Native compatibility patches

`antimony-distrib-cv.patch` maps libSBML's canonical `DISTRIB_UNCERTTYPE_COEFFICIENTOFVARIATION` enum to Antimony's coefficient-of-variation statistic. The canonical enum was added by [libSBML PR 499](https://github.com/sbmlteam/libsbml/pull/499); Antimony 3.3.0 only handles libSBML's older misspelled enum. Both spellings describe the same statistic. The report retains the spelling authored in the model, while Antimony exports its canonical property.

The patch is declared by path and SHA-256 in `browser-source.json`. `scripts/build_browser.py` archives the clean pinned Antimony revision, applies the patch to an isolated deterministic source directory, and verifies that cached inputs remain unchanged. The original source checkout stays clean. Update the pin, patch hash and generated artifacts together. Remove this patch when a reviewed upstream Antimony revision supplies the same mapping. Never edit generated WASM or JavaScript directly.
