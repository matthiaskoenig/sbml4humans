"""Check glossary coverage, technical details, navigation and links."""

import json
import re
import tomllib
from collections.abc import Iterator, Mapping
from pathlib import Path
from typing import Any

from tools.glossaryrules import UnknownRuleError, resolve_rule

from .anchors import _EXTERNAL, _IMAGE, _LINK, _anchors_of
from .config import (
    DOCS_DIR,
    EDGE_KINDS_PATH,
    NON_ELEMENT_TYPES,
    PACKAGE_HEADINGS,
    REFERENCE_DIR,
    SCHEMA_PATH,
    SITE_PATH,
)
from .model import GlossaryData, GlossaryError, SpecRef, _where
from .pages import reference_pages


# the properties every definition of the report model derived from `SBase` has;
# a definition carrying all of them is an element type of the report
SBASE_PROPERTIES = frozenset(
    {
        "pk",
        "sbmlType",
        "id",
        "metaId",
        "name",
        "sbo",
        "notes",
        "cvterms",
        "history",
        "xml",
    }
)

# the objects an element of the report carries which the report shows as one
# value: a rendered formula, the history block, a parameter with its value.
# The entry of the field explains them. Every other object an element carries
# inline, the comp and the fbc extensions and the trigger of an event, is shown
# field by field, so every one of its fields needs an entry `<field>.<name>`.
SINGLE_VALUE_DEFINITIONS = frozenset({"ConversionFactor", "Math", "ModelHistory"})

# Independently reviewed against the identifier sections of the Core and package
# specifications. The report schema can represent invalid documents without ids.
# Each entry gives the specification section, identifier datatype and native rule.
_REQUIRED_IDS = {
    "FunctionDefinition": (SpecRef("l3v2", "4.3.1"), "SId", 20307),
    "UnitDefinition": (SpecRef("l3v2", "4.4.1"), "UnitSId", 20419),
    "Compartment": (SpecRef("l3v2", "4.5.1"), "SId", 20517),
    "Species": (SpecRef("l3v2", "4.6.1"), "SId", 20623),
    "Parameter": (SpecRef("l3v2", "4.7.1"), "SId", 20706),
    "Reaction": (SpecRef("l3v2", "4.11.1"), "SId", 21110),
    "LocalParameter": (SpecRef("l3v2", "4.11.6"), "LocalSId", 21172),
    "ExternalModelDefinition": (SpecRef("comp", "3.3.2"), "SId", 1020303),
    "Submodel": (SpecRef("comp", "3.5.1"), "SId", 1020607),
    "Port": (SpecRef("comp", "3.4.3"), "PortSId", 1020803),
    "GeneProduct": (SpecRef("fbc3", "3.5"), "SId", 2021203),
    "Objective": (SpecRef("fbc3", "3.6"), "SId", 2020503),
    "QualitativeSpecies": (SpecRef("qual", "3.5"), "SId", 3020303),
}

_EDGE_KINDS = re.compile(r"EDGE_KINDS[^=]*=\s*\[(?P<kinds>[^\]]*)\]")


class Glossary(GlossaryData):
    """A parsed glossary with checks against the report and its documentation."""

    __slots__ = ()

    def validate_links(self, root: Path | None = None) -> None:
        """Check that every link of a description and every image resolves.

        A link to a reference page names a page the glossary generates, a link
        which starts with `../` a page of the documentation outside the
        reference, and a fragment an anchor of the page it points into, which is
        the page the entry itself is rendered on when the target is a bare
        `#anchor`.

        Args:
            root: the repository root. When it is given, a page outside the
                reference and every image of every page under `docs/` have to
                exist as well.

        Raises:
            GlossaryError: when a `[text](target.md)` link of a description does
                not name a generated page or an anchor of one, or when an image
                is missing.
        """
        anchors = {
            name: set(_anchors_of(page)) for name, page in reference_pages(self).items()
        }
        problems: list[str] = []
        for key, entry in self.entries():
            for text, target in _LINK.findall(entry.description):
                problem = _link_problem(target, anchors, self.entry_page(key), root)
                if problem is not None:
                    problems.append(
                        f"{key.dotted}: the link [{text}]({target}) {problem}",
                    )
        if root is not None:
            problems.extend(_missing_images(root))
        if problems:
            raise GlossaryError("\n".join(["broken links:", *problems]))

    def validate_navigation(self, root: Path) -> None:
        """Check that the navigation of the site lists every generated page.

        A type which is added to the glossary generates a page, which zensical
        builds and finds by its links, but which stays out of the navigation
        until `zensical.toml` names it.

        Args:
            root: the repository root.

        Raises:
            GlossaryError: with the pages the navigation does not list, or when
                the configuration of the site cannot be read.
        """
        try:
            configuration = tomllib.loads(_read(root / SITE_PATH))
        except tomllib.TOMLDecodeError as error:
            raise GlossaryError(f"{SITE_PATH}: {error}") from error
        project = configuration.get("project", {})
        listed = set(_navigation_pages(project.get("nav", [])))
        missing = [
            path
            for name in sorted(self.pages())
            if (path := f"{REFERENCE_DIR.name}/{name}") not in listed
        ]
        if missing:
            raise GlossaryError(
                "\n".join(
                    [
                        f"the navigation of {SITE_PATH} does not list every "
                        f"generated page:",
                        *missing,
                    ]
                )
            )

    def validate_coverage(self, root: Path) -> None:
        """Check that the glossary explains everything the report shows.

        Every definition of `report.schema.json` derived from `SBase` needs a
        type entry and every property of it needs an attribute entry, either on
        the type itself, on the shared `SBase` attributes or as a concept of the
        report. A property which every type carries is explained once, as a
        shared attribute or as a concept. A property which holds an object the
        report shows field by field, the comp and the fbc extensions or the
        trigger of an event, needs an entry `<property>.<field>` for every one
        of its fields. Every kind of `edgeKinds.ts` needs a link entry, and in
        the other direction every type entry of the glossary is a type of the
        report, except the shared attributes and the three packages, and every
        attribute entry of a type names a field of that type, except a field of
        the `report` package, which the application derives and which the report
        model therefore does not carry.

        Args:
            root: the repository root.

        Raises:
            GlossaryError: with the list of everything which has no entry or
                which the report does not have, when no definition of the report
                model carries the shared properties, or when the report model or
                the edge kinds cannot be read.
        """
        missing: list[str] = []
        schema = json.loads(_read(root / SCHEMA_PATH))
        defs: Mapping[str, Any] = schema.get("$defs", {})
        shared = self.types.get("SBase")
        shared_attributes = shared.attributes if shared else {}
        definitions = {
            name: definition.get("properties", {})
            for name, definition in sorted(defs.items())
            if set(definition.get("properties", {})) >= SBASE_PROPERTIES
        }
        if not definitions:
            raise GlossaryError(
                f"no definition of {SCHEMA_PATH} carries the properties of an SBase, "
                f"so the report model cannot be read: update SBASE_PROPERTIES "
                f"({', '.join(sorted(SBASE_PROPERTIES))}) to the fields of `SBase` "
                f"in model.py"
            )
        common = set.intersection(*(set(p) for p in definitions.values()))
        # the shared properties are the same in every definition
        shared_properties: Mapping[str, Any] = next(iter(definitions.values()))
        known_fields = {
            name: _known_fields(defs, properties)
            for name, properties in definitions.items()
        }
        known_fields["SBase"] = _known_fields(
            defs, {name: shared_properties[name] for name in common}
        )

        def covered(*names: str) -> bool:
            """Whether one of the names is explained somewhere in the glossary."""
            return any(
                name in shared_attributes or name in self.concepts for name in names
            )

        for property_name in sorted(common):
            for field_name in _fields(defs, shared_properties, property_name):
                if not covered(field_name):
                    missing.append(f"the shared field {field_name} has no entry")
        for name, properties in definitions.items():
            entry = self.types.get(name)
            if entry is None:
                missing.append(f"the type {name} of the report has no entry")
                continue
            for property_name in properties:
                if property_name in common:
                    continue
                for field_name in _fields(defs, properties, property_name):
                    if field_name not in entry.attributes and not covered(field_name):
                        missing.append(f"the field {name}.{field_name} has no entry")
        for key, entry in self.types.items():
            if key not in definitions and key not in NON_ELEMENT_TYPES:
                missing.append(f"the type {key} is not a type of the report")
            fields = known_fields.get(key)
            if fields is None:
                continue
            for name, attribute in entry.attributes.items():
                if name not in fields and attribute.package != "report":
                    where = _where(f"types.{key}.attributes.{name}", self.owners)
                    missing.append(f"{where} is not a field of {key} in the report")
        for kind in _edge_kinds(root / EDGE_KINDS_PATH):
            if kind not in self.links:
                missing.append(f"the link kind {kind} has no entry")
        if missing:
            raise GlossaryError(
                "\n".join(["the glossary does not cover the report:", *missing])
            )

    def validate_labels(self) -> None:
        """Check that what the specification names is labelled by that name.

        A type is labelled by the name of its class, `FunctionDefinition` and not
        "Function definition", and an attribute which cites a specification by
        the name it has there, `initialConcentration`, or `fbc:charge` for an
        attribute a package adds to a type of the core: a name is one word. An
        attribute the report adds cites no specification and is labelled in plain
        words, "derived units", so that a reader tells the two apart. A link kind
        is labelled by its key, which is the name of the attribute that refers.

        Raises:
            GlossaryError: with every label which is not such a name.
        """
        problems: list[str] = []
        for key, entry in self.types.items():
            if key not in PACKAGE_HEADINGS and entry.label != key:
                problems.append(
                    f"{_where(f'types.{key}', self.owners)}: the type is labelled "
                    f"'{entry.label}', not by its name '{key}'"
                )
            problems += [
                f"{_where(f'types.{key}.attributes.{name}', self.owners)}: the "
                f"attribute cites a specification and is labelled '{attribute.label}',"
                f" which is not a name of a specification"
                for name, attribute in entry.attributes.items()
                if attribute.spec is not None
                and not re.fullmatch(r"([a-z]+:)?[A-Za-z][A-Za-z0-9]*", attribute.label)
            ]
        # a link kind is the attribute which makes the reference, under the same name
        problems += [
            f"{_where(f'links.{key}', self.owners)}: the link kind is labelled "
            f"'{entry.label}', not by its name '{key}'"
            for key, entry in self.links.items()
            if entry.label != key
        ]
        if problems:
            raise GlossaryError("\n".join(["labels:", *problems]))

    def validate_technical(self) -> None:
        """Check the technical details an entry states about itself.

        An attribute which the report adds, rather than one of the
        specification, cites no `spec` and therefore cannot be `required` by
        one. A rule cited by `rules` has to resolve with libsbml and has to
        belong to the package of the entry which cites it: `core`, because
        every package error is a further condition on top of the core rules,
        or the package of the citing entry, which for an attribute is the
        package of the attribute when it states one, else the package of its
        type.

        Raises:
            GlossaryError: with every attribute which the report adds and
                which still states `required`, with every rule which is no
                validation rule of libsbml, and with every rule which belongs
                to a package foreign to the entry which cites it.
        """
        problems: list[str] = []
        for key, entry in self.entries():
            is_attribute = key.section == "types" and key.attribute is not None
            if is_attribute and entry.spec is None and entry.required is not None:
                problems.append(
                    f"{_where(key.dotted, self.owners)}: the report adds the attribute, "
                    f"it cannot be required"
                )
            owner = self.types.get(key.name) if is_attribute else None
            for code in entry.rules:
                try:
                    package = resolve_rule(code).package
                except UnknownRuleError:
                    problems.append(
                        f"{_where(key.dotted, self.owners)}: the rule {code} is not a "
                        f"rule of libsbml"
                    )
                    continue
                allowed = {"core", entry.package}
                if owner is not None:
                    allowed.add(owner.package)
                if package not in allowed:
                    expected = (
                        entry.package
                        if entry.package != "core"
                        else (owner.package if owner is not None else entry.package)
                    )
                    problems.append(
                        f"{_where(key.dotted, self.owners)}: the rule {code} is a rule "
                        f"of {package}, the entry belongs to {expected}"
                    )
        if problems:
            raise GlossaryError("\n".join(["technical details:", *problems]))

    def validate_types(self) -> None:
        """Check that every `type` resolves and that every data type is used.

        Raises:
            GlossaryError: with every `type` of an entry which resolves to
                neither a data type nor a type of the glossary, with every
                `type` which resolves to both, and with every data type which
                no attribute names as its `type` and no data type relates to.
        """
        problems: list[str] = []
        used: set[str] = set()
        for key, entry in self.entries():
            if entry.type is None:
                continue
            stripped = entry.type.removesuffix("[]")
            in_datatypes = stripped in self.datatypes
            in_types = stripped in self.types
            if in_datatypes and in_types:
                problems.append(
                    f"{_where(key.dotted, self.owners)}: the type '{entry.type}' is "
                    f"both a data type and a type of the glossary"
                )
            elif not in_datatypes and not in_types:
                problems.append(
                    f"{_where(key.dotted, self.owners)}: the type '{entry.type}' is "
                    f"neither a data type nor a type of the glossary"
                )
            elif in_datatypes:
                used.add(stripped)
        for entry in self.datatypes.values():
            used.update(name for name in entry.related if name in self.datatypes)
        problems += [
            f"{_where(f'datatypes.{key}', self.owners)}: the data type is not used"
            for key in self.datatypes
            if key not in used
        ]
        if problems:
            raise GlossaryError("\n".join(["data types:", *problems]))

    def validate_required(self) -> None:
        """Check specification attributes and the reviewed id requirement of each type.

        Raises:
            GlossaryError: with every attribute which cites a `spec` and does
                not state whether it is `required`, or with an incorrect id declaration.
        """
        problems = [
            f"{_where(key.dotted, self.owners)}: the attribute cites a specification "
            f"and does not state whether it is required"
            for key, entry in self.entries()
            if key.attribute is not None
            and entry.spec is not None
            and entry.required is None
        ]
        for name, owner in self.types.items():
            identifier = owner.attributes.get("id")
            expected = _REQUIRED_IDS.get(name)
            where = _where(f"types.{name}.attributes.id", self.owners)
            if expected is None:
                if identifier is not None and identifier.required is True:
                    problems.append(f"{where}: the specification makes the id optional")
                continue
            spec, datatype, rule = expected
            if identifier is None or (
                identifier.required is not True
                or identifier.label != "id"
                or identifier.type != datatype
                or identifier.spec != spec
                or identifier.package != owner.package
                or rule not in identifier.rules
            ):
                problems.append(
                    f"{where}: {spec.doc} {spec.section} requires an id of type "
                    f"{datatype}; declare it as required and cite rule {rule}"
                )
            if rule in owner.rules:
                problems.append(f"{where}: move rule {rule} from the element to its id")
        if problems:
            raise GlossaryError("\n".join(["required:", *problems]))


def _read(path: Path) -> str:
    """The content of a file the check reads, as a message instead of an OSError."""
    try:
        return path.read_text(encoding="utf-8")
    except OSError as error:
        raise GlossaryError(f"{path} cannot be read: {error}") from error


def _edge_kinds(path: Path) -> list[str]:
    """The `EDGE_KINDS` array of the frontend."""
    match = _EDGE_KINDS.search(_read(path))
    if match is None:
        raise GlossaryError(f"{path}: no EDGE_KINDS array")
    return re.findall(r'"([^"]+)"', match.group("kinds"))


def _ref(schema: Any) -> str | None:
    """The definition a property references directly, not through a list."""
    if not isinstance(schema, Mapping):
        return None
    target = schema.get("$ref")
    if isinstance(target, str):
        return target.rsplit("/", 1)[-1]
    for option in schema.get("anyOf", []):
        name = _ref(option)
        if name is not None:
            return name
    return None


def _fields(
    defs: Mapping[str, Any], properties: Mapping[str, Any], name: str
) -> list[str]:
    """The names the property of a report type needs an entry for.

    A property which holds a value, a list or an element of its own is one
    entry. A property which holds an object the report shows field by field,
    the comp or the fbc extension of an element or the trigger of an event, is
    explained field by field as `<property>.<field>`.
    """
    referenced = _ref(properties.get(name))
    if referenced is None or referenced in SINGLE_VALUE_DEFINITIONS:
        return [name]
    nested = defs.get(referenced, {}).get("properties", {})
    if not nested or set(nested) >= SBASE_PROPERTIES:
        # an element of the report, which has a type entry and a page of its own
        return [name]
    return [f"{name}.{field}" for field in nested]


def _known_fields(defs: Mapping[str, Any], properties: Mapping[str, Any]) -> set[str]:
    """Every name an attribute entry of a type may carry.

    The property itself, which an entry may explain as a whole, the names
    `_fields` asks an entry for, and `<property>.<field>` of an element the
    property holds, which the report shows as a column of its own.
    """
    names: set[str] = set()
    for name, schema in properties.items():
        names.add(name)
        names.update(_fields(defs, properties, name))
        referenced = _ref(schema)
        nested = defs.get(referenced, {}).get("properties", {}) if referenced else {}
        names.update(f"{name}.{field_name}" for field_name in nested)
    return names


def _missing_images(root: Path) -> list[str]:
    """Every image a page under `docs/` references and which does not exist."""
    problems: list[str] = []
    for page in sorted((root / DOCS_DIR).rglob("*.md")):
        for text, target in _IMAGE.findall(page.read_text(encoding="utf-8")):
            if _EXTERNAL.match(target):
                continue
            image = (page.parent / target.split("#", 1)[0]).resolve()
            if not image.is_file():
                relative = page.relative_to(root)
                problems.append(f"{relative}: the image ![{text}]({target}) is missing")
    return problems


def _link_problem(
    target: str,
    anchors: Mapping[str, set[str]],
    home: str,
    root: Path | None,
) -> str | None:
    """What is wrong with the target of a link of a description, or nothing.

    Args:
        target: the target of the link, as the description writes it.
        anchors: the anchors of every generated reference page, by file name.
        home: the page the description is rendered on, the page a bare `#anchor`
            points into.
        root: the repository root, when a page outside the reference can be read.
    """
    page, _, fragment = target.partition("#")
    if page and _EXTERNAL.match(page):
        return None
    if page.startswith("../"):
        # a page of the site outside the reference, for example `../sbml.md`;
        # it exists when the documentation is built
        if root is None:
            return None
        path = root / DOCS_DIR / page[3:]
        if not path.is_file():
            return "does not resolve to a page of the documentation"
        if fragment and fragment not in set(_anchors_of(_read(path))):
            return "does not resolve to an anchor of that page"
        return None
    page = page or home
    if page not in anchors:
        return "does not resolve to a reference page"
    if fragment and fragment not in anchors[page]:
        return f"does not resolve to an anchor of {page}"
    return None


def _navigation_pages(nav: Any) -> Iterator[str]:
    """Every page the navigation of the site names, however deeply it is nested."""
    if isinstance(nav, str):
        yield nav
    elif isinstance(nav, list):
        for item in nav:
            yield from _navigation_pages(item)
    elif isinstance(nav, Mapping):
        for value in nav.values():
            yield from _navigation_pages(value)
