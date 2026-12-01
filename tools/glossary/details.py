"""Render tooltips and help-dialog details, including their glossary links."""

import re
from collections.abc import Mapping
from typing import Any

from tools.glossaryrules import Rule

from .anchors import _EXTERNAL, _LINK, ReferenceAnchors, anchor
from .config import (
    CONCEPTS_PAGE,
    DATATYPES_PAGE,
    DOCS_URL,
    INDEX_PAGE,
    LINKS_PAGE,
    PAGE_HEADINGS,
    REFERENCE_DIR,
)
from .keys import EntryKey
from .model import Entry, GlossaryData, GlossaryError, SpecRef, _where
from .pages import _spec_label


def render_json(glossary: GlossaryData) -> dict[str, Any]:
    """The entries the application reads, without the descriptions.

    Args:
        glossary: the glossary to render.

    Returns:
        The content of `frontend/src/data/glossary.json`, sorted by key. Each type,
        attribute, link and concept supplies its label and tooltip summary.
        `rules` maps the number of every validation rule the glossary cites to
        the keys of the entries which cite it, sorted, so that the number of an
        issue of the report opens the entry which states its text.
    """
    return {
        "types": {
            name: {
                "label": entry.label,
                "summary": entry.summary,
                "package": entry.package,
                "attributes": {
                    field_name: {"label": attribute.label, "summary": attribute.summary}
                    for field_name, attribute in sorted(entry.attributes.items())
                },
            }
            for name, entry in sorted(glossary.types.items())
        },
        "links": _render_json_entries(glossary.links),
        "concepts": _render_json_entries(glossary.concepts),
        "rules": _render_json_rules(glossary),
    }


def _render_json_rules(glossary: GlossaryData) -> dict[str, list[str]]:
    """The keys of the entries which cite a rule, by the number of the rule.

    The numbers are sorted as numbers and written as the strings a json key
    is; the keys of one rule are sorted, so a type comes before its attributes.
    """
    citing: dict[int, set[str]] = {}
    for key, entry in glossary.entries():
        for code in entry.rules:
            citing.setdefault(code, set()).add(key.path)
    return {str(code): sorted(citing[code]) for code in sorted(citing)}


def _render_json_entries(entries: Mapping[str, Entry]) -> dict[str, Any]:
    """The link kinds or the concepts of the json, the tooltips of the application."""
    return {
        key: {"label": entry.label, "summary": entry.summary}
        for key, entry in sorted(entries.items())
    }


_KIND_OF_SECTION: Mapping[str, str] = {
    "links": "link",
    "concepts": "concept",
    "datatypes": "datatype",
}


def _link_keys(
    glossary: GlossaryData, reference: ReferenceAnchors
) -> dict[str, dict[str, str]]:
    """The key every anchor of every reference page resolves to, by page name.

    The empty string is the anchor of the page itself. `links.md`,
    `concepts.md` and `datatypes.md` carry no such empty key, because none of
    the three explains anything of its own: `rewrite_links` turns a bare link
    to one of them into the absolute url of the site instead of a `glossary:`
    key, exactly as it does for `index.md`, which is not a page of this map at
    all.

    Args:
        glossary: the glossary to build the map from.
        reference: the anchors shared by the outputs of this rendering pass.
    """
    keys: dict[str, dict[str, str]] = {}
    for entry in glossary.types.values():
        page = f"{entry.slug}.md"
        type_key = EntryKey("types", entry.key).path
        anchors: dict[str, str] = {"": type_key}
        for heading in (anchor(entry.label), *(anchor(h) for h in PAGE_HEADINGS)):
            anchors[heading] = type_key
        for name, attribute_anchor in reference.attributes(entry).items():
            anchors[attribute_anchor] = EntryKey("types", entry.key, name).path
        keys[page] = anchors
    keys[LINKS_PAGE] = {
        anchor(entry.label): EntryKey("links", entry.key).path
        for entry in glossary.links.values()
    }
    keys[CONCEPTS_PAGE] = {
        anchor(entry.label): EntryKey("concepts", entry.key).path
        for entry in glossary.concepts.values()
    }
    datatype_anchors = reference.datatypes
    keys[DATATYPES_PAGE] = {
        datatype_anchors[entry.key]: EntryKey("datatypes", entry.key).path
        for entry in glossary.datatypes.values()
    }
    return keys


def _site_url(page: str, fragment: str) -> str:
    """The absolute url of a page of the site, in its directory url form.

    Args:
        page: the page relative to the root of the documentation, with its
            `.md` suffix; `index.md` is the root of the site, and `index.md`
            of a directory (`reference/index.md`) is that directory itself,
            never a trailing `.../index/` segment of its own.
        fragment: the anchor of the page, or an empty string for the page
            itself.
    """
    slug = page.removesuffix(".md")
    if slug == "index" or slug.endswith("/index"):
        slug = slug.removesuffix("index").rstrip("/")
    base = DOCS_URL if not slug else f"{DOCS_URL}{slug}/"
    return f"{base}#{fragment}" if fragment else base


def rewrite_links(
    description: str, home: str, keys: Mapping[str, Mapping[str, str]]
) -> str:
    """Rewrite every link of a description for the help dialog.

    A link into the generated reference becomes a `glossary:<key>` link, which
    the frontend resolves by opening the entry of that key instead of
    following it; a link to a page of the site outside the reference, written
    `../page.md`, and a link to a page of the reference which explains nothing
    of its own become the absolute url of that page on the documentation site.
    An external link and an image are left untouched.

    Args:
        description: the markdown of one entry.
        home: the page the entry is rendered on, the page a bare `#anchor`
            link points into.
        keys: the key of every anchor of every reference page, from
            `_link_keys`.

    Returns:
        The description with every link target rewritten.

    Raises:
        GlossaryError: a link does not resolve through `keys` or through a
            page of the site outside the reference.
    """

    def replace(match: re.Match[str]) -> str:
        text, target = match.group(1), match.group(2)
        page, _, fragment = target.partition("#")
        if page and _EXTERNAL.match(page):
            return match.group(0)
        if page.startswith("../"):
            return f"[{text}]({_site_url(page[3:], fragment)})"
        page = page or home
        if page != INDEX_PAGE:
            key = keys.get(page, {}).get(fragment)
            if key is not None:
                return f"[{text}](glossary:{key})"
            if fragment:
                raise GlossaryError(f"the link [{text}]({target}) does not resolve")
        return f"[{text}]({_site_url(f'{REFERENCE_DIR.name}/{page}', fragment)})"

    return _LINK.sub(replace, description)


def _spec_detail(glossary: GlossaryData, spec: SpecRef) -> dict[str, str]:
    """The `spec` field of a details entry."""
    document = glossary.specs[spec.doc]
    detail: dict[str, str] = {"label": _spec_label(document, spec), "url": document.url}
    if spec.section:
        detail["section"] = spec.section
    return detail


def _rule_detail(rule: Rule) -> dict[str, Any]:
    """One rule of the `rules` field of a details entry."""
    detail: dict[str, Any] = {
        "id": rule.id,
        "severity": rule.severity,
        "message": rule.message,
    }
    if rule.section:
        detail["section"] = rule.section
    return detail


def _render_detail(
    key: EntryKey,
    entry: Entry,
    glossary: GlossaryData,
    keys: Mapping[str, Mapping[str, str]],
    reference: ReferenceAnchors,
) -> dict[str, Any]:
    """One entry of `frontend/src/data/glossary-details.json`.

    Args:
        key: the section, name and optional attribute of the entry.
        entry: the entry itself.
        glossary: the glossary the entry belongs to, to resolve its `spec`,
            its `type` and the links of its description.
        keys: the key of every anchor of every reference page, from
            `_link_keys`.
        reference: the anchors of the rendered reference pages.

    Returns:
        The entry of the `entries` map of the details, a field left out when
        the entry does not state it.

    Raises:
        GlossaryError: a link of the description does not resolve, or a `type`
            of the entry resolves to neither a data type nor a type of the
            glossary.
    """
    section = key.section
    home = glossary.entry_page(key)
    try:
        description = rewrite_links(entry.description, home, keys)
    except GlossaryError as error:
        raise GlossaryError(f"{key.path}: {error}") from error

    if key.attribute is not None:
        owner = glossary.types[key.name]
        kind = "attribute"
        docs = (
            f"{REFERENCE_DIR.name}/{owner.slug}/"
            f"#{reference.attributes(owner)[key.attribute]}"
        )
    elif section == "types":
        kind = "type"
        docs = f"{REFERENCE_DIR.name}/{entry.slug}/"
    elif section == "datatypes":
        kind = _KIND_OF_SECTION[section]
        docs = f"{REFERENCE_DIR.name}/{section}/#{reference.datatypes[entry.key]}"
    else:
        kind = _KIND_OF_SECTION[section]
        docs = f"{REFERENCE_DIR.name}/{section}/#{anchor(entry.label)}"

    detail: dict[str, Any] = {
        "kind": kind,
        "label": entry.label,
        "summary": entry.summary,
        "description": description,
        "package": entry.package,
        "docs": docs,
    }
    if key.attribute is not None:
        detail["owner"] = EntryKey("types", key.name).path
    if entry.type is not None:
        type_key = glossary.type_key(entry.type)
        if type_key is None:
            raise GlossaryError(
                f"{_where(key.dotted, glossary.owners)}: the type '{entry.type}' "
                f"resolves to nothing"
            )
        detail["type"] = {"label": entry.type, "key": type_key}
    if entry.spec is not None:
        detail["spec"] = _spec_detail(glossary, entry.spec)
    if entry.required is not None:
        detail["required"] = entry.required
    if entry.default is not None:
        detail["default"] = entry.default
    rules = glossary.resolved_rules(entry)
    if rules:
        detail["rules"] = [_rule_detail(rule) for rule in rules]
    if kind == "type":
        if entry.attributes:
            detail["attributes"] = [
                EntryKey("types", entry.key, name).path for name in entry.attributes
            ]
        if entry.related:
            detail["related"] = [EntryKey("types", name).path for name in entry.related]
    if kind == "datatype":
        if entry.related:
            detail["related"] = [
                EntryKey("datatypes", name).path for name in entry.related
            ]
        if entry.values:
            detail["values"] = list(entry.values)
    return detail


def render_details(
    glossary: GlossaryData, *, reference: ReferenceAnchors | None = None
) -> dict[str, Any]:
    """The description and the technical details of every entry, for the help dialog.

    Args:
        glossary: the glossary to render.
        reference: the anchors shared by the outputs of this rendering pass.

    Returns:
        The content of `frontend/src/data/glossary-details.json`: one entry
        per key of `GlossaryData.entries()`, sorted by key, a field left out when
        the entry does not state it.

    Raises:
        GlossaryError: a link of a description does not resolve to a
            `glossary:` key or to a page of the site outside the reference, or
            a `type` of an entry resolves to neither a data type nor a type of
            the glossary.
    """
    reference = reference or ReferenceAnchors(glossary)
    keys = _link_keys(glossary, reference)
    entries = {
        key.path: _render_detail(key, entry, glossary, keys, reference)
        for key, entry in glossary.entries()
    }
    return {"entries": dict(sorted(entries.items()))}
