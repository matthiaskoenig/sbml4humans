"""Render the generated Markdown reference pages."""

from collections.abc import Iterable, Mapping

from tools.glossaryrules import Rule

from .anchors import ReferenceAnchors
from .config import (
    CONCEPTS_PAGE,
    DATATYPES_PAGE,
    INDEX_PAGE,
    LINKS_PAGE,
    NON_ELEMENT_TYPES,
    PACKAGE_HEADINGS,
)
from .model import Entry, GlossaryData, SpecDocument, SpecRef


def _sentence(summary: str) -> str:
    """A summary as a sentence, for the lead paragraph of a page."""
    return f"{summary[:1].upper()}{summary[1:]}."


def _cell(text: str | None) -> str:
    """One cell of a markdown table, a dash when there is nothing to show."""
    return (text or "-").replace("|", "\\|")


def _spec_label(document: SpecDocument, spec: SpecRef) -> str:
    """The label of a section of a specification, for example `core 4.6.3`.

    It names the document and the section, so that a table of a type which
    mixes the core specification with a package says which document a section
    belongs to.
    """
    return f"{document.short} {spec.section}" if spec.section else document.short


def _spec_link(glossary: GlossaryData, spec: SpecRef | None) -> str:
    """The specification section of an entry as a link into the document."""
    if spec is None:
        return "-"
    document = glossary.specs[spec.doc]
    return f"[{_spec_label(document, spec)}]({document.url})"


def _required_cell(required: bool | None) -> str:
    """The `required` column of an attribute row: `required`, `optional` or `-`."""
    if required is None:
        return "-"
    return "required" if required else "optional"


def _escape_rule_message(message: str) -> str:
    """A rule message with its angle brackets escaped so markdown shows them literally.

    A message of libsbml names an element with an angle bracket, `<species>`,
    which markdown would otherwise read as an (unknown) html tag.
    """
    return message.replace("<", "&lt;").replace(">", "&gt;")


def _rule_lines(rules: Iterable[Rule]) -> list[str]:
    """One list item per validation rule: its number, its severity and its message."""
    return [
        f"- `{rule.id}` ({rule.severity}): {_escape_rule_message(rule.message)}"
        for rule in rules
    ]


def _type_cell(
    glossary: GlossaryData, type_name: str | None, datatype_anchors: Mapping[str, str]
) -> str:
    """The `type` column of an attribute row, linking its data type or its type page.

    Args:
        glossary: the glossary to resolve the type against.
        type_name: the `type` of the attribute, as written.
        datatype_anchors: the anchor of every data type on `datatypes.md`, from the rendering pass.
    """
    if not type_name:
        return "-"
    key = glossary.type_key(type_name)
    if key is None:
        return f"`{type_name}`"
    section, _, name = key.partition("/")
    href = (
        f"{DATATYPES_PAGE}#{datatype_anchors[name]}"
        if section == "datatypes"
        else f"{glossary.types[name].slug}.md"
    )
    return f"[`{type_name}`]({href})"


def _table_rows(header: Iterable[str], rows: Iterable[Iterable[str]]) -> list[str]:
    """A markdown table, empty when it has no row."""
    columns = list(header)
    body = [f"| {' | '.join(row)} |" for row in rows]
    if not body:
        return []
    return [
        f"| {' | '.join(columns)} |",
        f"| {' | '.join('---' for _ in columns)} |",
        *body,
    ]


def _attribute_rows(
    glossary: GlossaryData,
    attributes: Iterable[Entry],
    anchors: Mapping[str, str],
    datatype_anchors: Mapping[str, str],
    *,
    with_spec: bool,
) -> list[list[str]]:
    """One row per attribute, its label linking the block which describes it.

    `with_spec` also decides whether the row states `required`: a field the
    report adds cites no specification and is therefore never required, so
    the table of the report fields carries no such column.
    """
    rows = []
    for attribute in attributes:
        row = [
            f"[{_cell(attribute.label)}](#{anchors[attribute.key]})",
            _type_cell(glossary, attribute.type, datatype_anchors),
        ]
        if with_spec:
            row.append(_required_cell(attribute.required))
        row.append(_cell(attribute.summary))
        if with_spec:
            row.append(_spec_link(glossary, attribute.spec))
        rows.append(row)
    return rows


def _attribute_details(
    glossary: GlossaryData, attributes: Iterable[Entry], anchors: Mapping[str, str]
) -> list[str]:
    """One block per attribute: its anchor and its label, then its description.

    The table above is the index, the blocks are what a reader of a single
    attribute wants, and the anchor of the block is what the row of the table
    and every link of the site point at. A default is stated as a paragraph of
    its own below the description, and the rules the attribute cites follow as
    a list.
    """
    lines: list[str] = []
    for attribute in attributes:
        lines += [
            f'<span id="{anchors[attribute.key]}"></span>**{attribute.label}**',
            "",
            attribute.description,
            "",
        ]
        if attribute.default is not None:
            lines += [f"Default: {attribute.default}.", ""]
        rules = glossary.resolved_rules(attribute)
        if rules:
            lines += [*_rule_lines(rules), ""]
    return lines


def render_type_page(
    glossary: GlossaryData, entry: Entry, *, reference: ReferenceAnchors | None = None
) -> str:
    """The reference page of one element type.

    Args:
        glossary: the glossary the entry belongs to.
        reference: the anchors shared by the outputs of this rendering pass.
        entry: the type entry.

    Returns:
        The markdown of `docs/reference/<slug>.md`.
    """
    lines = [
        f"# {entry.label}",
        "",
        _sentence(entry.summary),
        "",
        entry.description,
        "",
    ]

    attributes = [a for a in entry.attributes.values() if a.package != "report"]
    report_fields = [a for a in entry.attributes.values() if a.package == "report"]
    reference = reference or ReferenceAnchors(glossary)
    anchors = reference.attributes(entry)
    datatype_anchors = reference.datatypes

    rows = _attribute_rows(
        glossary, attributes, anchors, datatype_anchors, with_spec=True
    )
    if rows:
        lines += ["## Attributes", ""]
        lines += _table_rows(
            ["attribute", "type", "required", "meaning", "specification"], rows
        )
        lines += [""]
    if entry.key not in NON_ELEMENT_TYPES and "SBase" in glossary.types:
        lines += [
            "Every element of a model also carries the "
            "[common attributes](sbase.md) of `SBase`.",
            "",
        ]
    lines += _attribute_details(glossary, attributes, anchors)

    rows = _attribute_rows(
        glossary, report_fields, anchors, datatype_anchors, with_spec=False
    )
    if rows:
        lines += ["## In the report", ""]
        lines += _table_rows(["field", "type", "meaning"], rows)
        lines += [""]
        lines += _attribute_details(glossary, report_fields, anchors)

    if entry.rules:
        lines += [
            "## Validation rules",
            "",
            *_rule_lines(glossary.resolved_rules(entry)),
            "",
        ]

    if entry.related:
        lines += ["## Related elements", ""]
        for name in entry.related:
            related = glossary.types[name]
            lines.append(f"- [{related.label}]({related.slug}.md): {related.summary}")
        lines += [""]

    if entry.spec is not None:
        document = glossary.specs[entry.spec.doc]
        section = f", Section {entry.spec.section}" if entry.spec.section else ""
        lines += [
            "## Specification",
            "",
            f"[{document.label}]({document.url}){section} ({document.citation}).",
            "",
        ]
    return "\n".join(lines).rstrip("\n") + "\n"


def render_index_page(glossary: GlossaryData) -> str:
    """The index of the reference, the types grouped by package."""
    lines = [
        "# Reference",
        "",
        "Every element type a report shows, the attributes of the elements and the "
        "fields the report adds. The pages are generated from the glossary of the "
        "repository, which is also the source of the tooltips of the application.",
        "",
        f"The [link kinds]({LINKS_PAGE}) explain how the elements of a report "
        f"reference each other, the [report concepts]({CONCEPTS_PAGE}) explain what "
        f"the report computes on top of the model, and the [data types]"
        f"({DATATYPES_PAGE}) explain the values its attributes and its fields carry.",
        "",
    ]
    for package, heading in PACKAGE_HEADINGS.items():
        entries = [
            entry for entry in glossary.types.values() if entry.package == package
        ]
        if not entries:
            continue
        rows = [
            [f"[{entry.label}]({entry.slug}.md)", _cell(entry.summary)]
            for entry in entries
        ]
        lines += [f"## {heading}", ""]
        lines += _table_rows(["element", "meaning"], rows)
        lines += [""]
    return "\n".join(lines).rstrip("\n") + "\n"


def _render_entries_page(
    title: str, lead: str, entries: Iterable[Entry], glossary: GlossaryData
) -> str:
    """A page with one section per entry, used for the links and the concepts."""
    lines = [f"# {title}", "", lead, ""]
    for entry in entries:
        lines += [
            f"## {entry.label}",
            "",
            _sentence(entry.summary),
            "",
            entry.description,
        ]
        if entry.spec is not None:
            document = glossary.specs[entry.spec.doc]
            section = f", Section {entry.spec.section}" if entry.spec.section else ""
            lines += ["", f"[{document.label}]({document.url}){section}."]
        lines += [""]
    return "\n".join(lines).rstrip("\n") + "\n"


def render_links_page(glossary: GlossaryData) -> str:
    """The page of the link kinds of the report."""
    return _render_entries_page(
        "Link kinds",
        "An element of a report references other elements, and is referenced by "
        'others. The inspector groups both directions by kind under "References" '
        'and "Referenced by", the tables link the referenced element directly.',
        glossary.links.values(),
        glossary,
    )


def render_concepts_page(glossary: GlossaryData) -> str:
    """The page of the concepts the report adds to a model."""
    return _render_entries_page(
        "Report concepts",
        "A report shows more than the model file contains: it resolves references, "
        "derives units, renders the math and names every element. These are the "
        "fields the report computes.",
        glossary.concepts.values(),
        glossary,
    )


def render_datatypes_page(
    glossary: GlossaryData, *, reference: ReferenceAnchors | None = None
) -> str:
    """The page of the data types an attribute or a field of the report may carry.

    Rendered even when the glossary has no data type yet, so that the page,
    its entry of the navigation and every link into it stay stable from the
    moment this module ships.

    Args:
        glossary: the glossary to render.
        reference: the anchors shared by the outputs of this rendering pass.

    Returns:
        The markdown of `docs/reference/datatypes.md`, one `##` section per
        data type.
    """
    anchors = (reference or ReferenceAnchors(glossary)).datatypes
    lines = [
        "# Data types",
        "",
        "A data type is the kind of value an attribute or a field the report adds "
        "carries, for example a number, an identifier or a fragment of markup. The "
        "`type` column of every other page of the reference links here.",
        "",
    ]
    for entry in glossary.datatypes.values():
        lines += [
            f"## `{entry.label}` {{#{anchors[entry.key]}}}",
            "",
            _sentence(entry.summary),
            "",
            entry.description,
        ]
        if entry.values:
            lines += ["", *[f"- `{value}`" for value in entry.values]]
        if entry.spec is not None:
            document = glossary.specs[entry.spec.doc]
            section = f", Section {entry.spec.section}" if entry.spec.section else ""
            lines += ["", f"[{document.label}]({document.url}){section}."]
        lines += [""]
    return "\n".join(lines).rstrip("\n") + "\n"


def reference_pages(
    glossary: GlossaryData, *, reference: ReferenceAnchors | None = None
) -> dict[str, str]:
    """Every generated reference page with its markdown, by file name."""
    reference = reference or ReferenceAnchors(glossary)
    pages = {
        INDEX_PAGE: render_index_page(glossary),
        LINKS_PAGE: render_links_page(glossary),
        CONCEPTS_PAGE: render_concepts_page(glossary),
        DATATYPES_PAGE: render_datatypes_page(glossary, reference=reference),
    }
    for entry in glossary.types.values():
        pages[f"{entry.slug}.md"] = render_type_page(
            glossary, entry, reference=reference
        )
    return pages
