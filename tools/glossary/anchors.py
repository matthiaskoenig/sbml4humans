"""Markdown anchors shared by reference pages, validation and help links."""

import re
from collections.abc import Iterable

from .config import PAGE_HEADINGS
from .model import Entry, GlossaryData


_LINK = re.compile(r"(?<!!)\[([^\]]*)\]\(([^)\s]+)\)")
_IMAGE = re.compile(r"!\[([^\]]*)\]\(([^)\s]+)\)")
_EXTERNAL = re.compile(r"^(https?:|mailto:|#|/)")
_HEADING = re.compile(r"^#{1,6}\s+(?P<text>.*?)\s*(?:\{#(?P<id>[^}\s]+)\})?\s*$")
_ELEMENT_ID = re.compile(r'\bid="([^"]+)"')
_FENCE = re.compile(r"^\s*(```|~~~)")


def anchor(label: str) -> str:
    """The anchor of a label on its page: lower case, spaces become dashes.

    It is the anchor the headings of the generated pages get, and the anchor the
    links of the site point at.
    """
    return re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-")


def _entry_anchors(entries: Iterable[Entry], reserved: Iterable[str]) -> dict[str, str]:
    """The anchor of every entry of one page, by key and unique within the page.

    The first entry with a label keeps the anchor of the label, every further
    entry with the same label gets a numbered suffix: a reaction explains both
    the kinetic law of the model and the formula the report renders from it,
    both labelled "kinetic law", and the two blocks need two ids.

    Args:
        entries: the entries of the page, in the order they are rendered in.
        reserved: the anchors the page already carries, its headings.
    """
    used = set(reserved)
    anchors: dict[str, str] = {}
    for entry in entries:
        base = anchor(entry.label)
        candidate, index = base, 1
        while candidate in used:
            index += 1
            candidate = f"{base}-{index}"
        used.add(candidate)
        anchors[entry.key] = candidate
    return anchors


def _anchors_of(page: str) -> list[str]:
    """Every anchor a markdown page offers, in the order of the page.

    A heading carries the anchor of its text, or the identifier an attribute
    list `{#id}` gives it, and an element written as HTML carries the id of its
    `id` attribute. The anchors are not made unique here, so that a page which
    offers one of them twice stays visible to the test which forbids it.
    """
    anchors: list[str] = []
    fenced = False
    for line in page.splitlines():
        if _FENCE.match(line):
            fenced = not fenced
            continue
        if fenced:
            continue
        heading = _HEADING.match(line) if line.startswith("#") else None
        if heading is not None:
            anchors.append(heading.group("id") or anchor(heading.group("text")))
        anchors.extend(_ELEMENT_ID.findall(line))
    return anchors


def _type_page_anchors(entry: Entry) -> dict[str, str]:
    """The anchor of every attribute and report field of a type page, by attribute key.

    The headings of the page are reserved first, so that an attribute never
    collides with `## Attributes`, `## In the report`, `## Related elements` or
    `## Specification`, and two attributes of one type which share a label
    still get an anchor of their own each.

    Args:
        entry: the type entry.
    """
    attributes = [a for a in entry.attributes.values() if a.package != "report"]
    report_fields = [a for a in entry.attributes.values() if a.package == "report"]
    return _entry_anchors(
        [*attributes, *report_fields],
        [anchor(entry.label), *(anchor(heading) for heading in PAGE_HEADINGS)],
    )


class ReferenceAnchors:
    """The anchors shared by all outputs in one rendering pass."""

    def __init__(self, glossary: GlossaryData) -> None:
        """Prepare data type anchors and collect type pages as they are rendered."""
        self.datatypes = _entry_anchors(glossary.datatypes.values(), ())
        self._types: dict[str, dict[str, str]] = {}

    def attributes(self, entry: Entry) -> dict[str, str]:
        """Resolve the anchors for a type once, including duplicate labels."""
        if entry.key not in self._types:
            self._types[entry.key] = _type_page_anchors(entry)
        return self._types[entry.key]
