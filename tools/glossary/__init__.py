"""Generate the tooltips, help details and reference pages from `glossary/*.toml`.

Run `python -m tools.glossary` to write the outputs or pass `--check` to verify them.
"""

from .cli import check, main, write
from .details import render_details, render_json
from .model import GlossaryError
from .pages import reference_pages
from .validation import Glossary


__all__ = [
    "Glossary",
    "GlossaryError",
    "check",
    "main",
    "reference_pages",
    "render_details",
    "render_json",
    "write",
]
