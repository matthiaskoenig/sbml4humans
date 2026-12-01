"""Repository paths and names shared by the glossary outputs."""

from collections.abc import Mapping
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[2]

GLOSSARY_DIR = Path("glossary")
JSON_PATH = Path("frontend/src/data/glossary.json")
DETAILS_PATH = Path("frontend/src/data/glossary-details.json")
REFERENCE_DIR = Path("docs/reference")
DOCS_DIR = Path("docs")
SCHEMA_PATH = Path("frontend/src/schema/report.schema.json")
EDGE_KINDS_PATH = Path("frontend/src/data/edgeKinds.ts")
SITE_PATH = Path("zensical.toml")

# the `site_url` of `zensical.toml`; `render_details` rewrites a link of a
# description into an absolute url of the site and cannot read the
# configuration itself without the repository root, so it is a constant,
# checked against `zensical.toml` by a test of the repository
DOCS_URL = "https://matthiaskoenig.github.io/sbml4humans/docs/"

INDEX_PAGE = "index.md"
LINKS_PAGE = "links.md"
CONCEPTS_PAGE = "concepts.md"
# the page of the data types, whose name and anchors the details need as well,
# to rewrite a link into one of its entries
DATATYPES_PAGE = "datatypes.md"

# the headings of a generated type page below its title; their anchors are
# taken before the attributes of the page get theirs
PAGE_HEADINGS = (
    "Attributes",
    "In the report",
    "Validation rules",
    "Related elements",
    "Specification",
)

# the packages of the report in the order of the reference index
PACKAGE_HEADINGS: Mapping[str, str] = {
    "core": "Core",
    "comp": "Hierarchical models (comp)",
    "fbc": "Flux balance constraints (fbc)",
    "qual": "Qualitative models (qual)",
    "distrib": "Distributions (distrib)",
    "report": "Added by the report",
}

# the type entries which are not an element type of the report: the shared
# attributes of `SBase` and the three packages, which have a page of their own
NON_ELEMENT_TYPES = frozenset({"SBase", "comp", "fbc", "qual", "distrib"})
