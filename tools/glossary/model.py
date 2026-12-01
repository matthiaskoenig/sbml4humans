"""Glossary model, TOML parsing and source locations."""

import tomllib
from collections.abc import Iterator, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal, Self

from tools.glossaryrules import Rule, resolve_rule

from .config import CONCEPTS_PAGE, DATATYPES_PAGE, INDEX_PAGE, LINKS_PAGE
from .keys import EntryKey


_ENTRY_KEYS = frozenset(
    {
        "label",
        "summary",
        "description",
        "package",
        "spec",
        "type",
        "related",
        "attributes",
        "rules",
    }
)
_ATTRIBUTE_KEYS = frozenset(
    {
        "label",
        "summary",
        "description",
        "package",
        "spec",
        "type",
        "required",
        "default",
        "rules",
    }
)
_DATATYPE_KEYS = frozenset(
    {"label", "summary", "description", "package", "spec", "related", "values"}
)
_SPEC_KEYS = frozenset({"doc", "section"})
_SPEC_DOCUMENT_KEYS = frozenset({"label", "short", "citation", "url"})
_SECTIONS = ("specs", "types", "links", "concepts", "datatypes")


class GlossaryError(Exception):
    """A glossary which is incomplete, inconsistent or not regenerated."""


@dataclass(frozen=True, slots=True)
class SpecDocument:
    """A specification document an entry can cite."""

    key: str
    label: str
    citation: str
    url: str
    short: str


@dataclass(frozen=True, slots=True)
class SpecRef:
    """The section of a specification document which defines an entry."""

    doc: str
    section: str | None = None


@dataclass(frozen=True, slots=True)
class Entry:
    """One explanation of the glossary: a type, an attribute, a link, a concept or a data type."""

    key: str
    label: str
    summary: str
    description: str
    package: str = "core"
    spec: SpecRef | None = None
    type: str | None = None
    related: tuple[str, ...] = ()
    attributes: Mapping[str, "Entry"] = field(default_factory=dict)
    required: bool | None = None
    default: str | None = None
    rules: tuple[int, ...] = ()
    values: tuple[str, ...] = ()

    @property
    def slug(self) -> str:
        """The file name of the reference page of a type, without the suffix."""
        return self.key.lower()


@dataclass(frozen=True, slots=True)
class GlossaryData:
    """Every explanation of the report, read from `glossary/*.toml`."""

    specs: Mapping[str, SpecDocument]
    types: Mapping[str, Entry]
    links: Mapping[str, Entry]
    concepts: Mapping[str, Entry]
    datatypes: Mapping[str, Entry]
    # the file every key was read from, for the messages of the checks
    owners: Mapping[str, Path] = field(default_factory=dict)

    @classmethod
    def from_directory(cls, path: Path) -> Self:
        """Read every `*.toml` of the directory into one glossary.

        Args:
            path: the directory holding the glossary files.

        Returns:
            The merged glossary of every file, in the order of the files.

        Raises:
            GlossaryError: when a file is not readable as TOML, when two files
                define the same key, when an entry misses `label`, `summary` or
                `description`, when a `spec` points at an unknown document or
                when a `related` type does not exist.
        """
        files = sorted(path.glob("*.toml"))
        if not files:
            raise GlossaryError(f"no glossary file in {path}")

        data: dict[str, Any] = {}
        owners: dict[str, Path] = {}
        for file in files:
            try:
                content = tomllib.loads(file.read_text(encoding="utf-8"))
            except tomllib.TOMLDecodeError as error:
                raise GlossaryError(f"{file.name}: {error}") from error
            unknown = sorted(set(content) - set(_SECTIONS))
            if unknown:
                raise GlossaryError(
                    f"{file.name}: unknown section {', '.join(unknown)}, "
                    f"expected {', '.join(_SECTIONS)}"
                )
            _merge(data, content, "", owners, file)

        specs = {
            key: _spec_document(key, table, f"specs.{key}", owners)
            for key, table in data.get("specs", {}).items()
        }
        types = {
            key: _entry(key, table, f"types.{key}", owners, kind="type")
            for key, table in data.get("types", {}).items()
        }
        links = {
            key: _entry(key, table, f"links.{key}", owners, kind="nested")
            for key, table in data.get("links", {}).items()
        }
        concepts = {
            key: _entry(key, table, f"concepts.{key}", owners, kind="nested")
            for key, table in data.get("concepts", {}).items()
        }
        datatypes = {
            key: _entry(key, table, f"datatypes.{key}", owners, kind="datatype")
            for key, table in data.get("datatypes", {}).items()
        }
        glossary = cls(
            specs=specs,
            types=types,
            links=links,
            concepts=concepts,
            datatypes=datatypes,
            owners=owners,
        )
        glossary._validate_references()
        return glossary

    def entries(self) -> Iterator[tuple[EntryKey, Entry]]:
        """Every entry with its section, name and optional attribute."""
        for section, entries in (
            ("types", self.types),
            ("links", self.links),
            ("concepts", self.concepts),
            ("datatypes", self.datatypes),
        ):
            for key, entry in entries.items():
                yield EntryKey(section, key), entry
                for name, attribute in entry.attributes.items():
                    yield EntryKey(section, key, name), attribute

    def pages(self) -> set[str]:
        """The file names of the generated reference pages."""
        return {INDEX_PAGE, LINKS_PAGE, CONCEPTS_PAGE, DATATYPES_PAGE} | {
            f"{entry.slug}.md" for entry in self.types.values()
        }

    def entry_page(self, key: EntryKey) -> str:
        """The generated reference page that contains this entry."""
        section = key.section
        if section == "types":
            return f"{self.types[key.name].slug}.md"
        if section == "links":
            return LINKS_PAGE
        if section == "concepts":
            return CONCEPTS_PAGE
        return DATATYPES_PAGE

    def type_key(self, name: str) -> str | None:
        """The entry a `type` value of an attribute names, for a link into its page.

        Args:
            name: the `type` of an attribute, as written; a list notation
                `Foo[]` is stripped to `Foo` before the lookup.

        Returns:
            `"datatypes/<name>"` when the stripped name is a data type,
            `"types/<name>"` when it is a type of the glossary, `None` when it
            is neither.
        """
        stripped = name.removesuffix("[]")
        if stripped in self.datatypes:
            return EntryKey("datatypes", stripped).path
        if stripped in self.types:
            return EntryKey("types", stripped).path
        return None

    def resolved_rules(self, entry: Entry) -> list[Rule]:
        """The validation rules an entry cites, resolved with libsbml.

        Args:
            entry: a type or an attribute of the glossary.

        Returns:
            The `Rule` of every number of `entry.rules`, in the order they are
            cited.

        Raises:
            UnknownRuleError: a number of `entry.rules` is not a validation
                rule of libsbml.
        """
        return [resolve_rule(code) for code in entry.rules]

    def _validate_references(self) -> None:
        """Check that every `spec` and every `related` entry exists.

        A `related` type of a type entry names a type, a `related` type of a
        data type names a data type.
        """
        for key, entry in self.entries():
            if entry.spec is not None and entry.spec.doc not in self.specs:
                raise GlossaryError(
                    f"{_where(key.dotted, self.owners)}: the spec document "
                    f"'{entry.spec.doc}' is not defined, known documents are "
                    f"{', '.join(sorted(self.specs)) or 'none'}"
                )
            section = key.section
            related_entries = self.datatypes if section == "datatypes" else self.types
            for name in entry.related:
                if name not in related_entries:
                    raise GlossaryError(
                        f"{_where(key.dotted, self.owners)}: the related type '{name}' has "
                        f"no entry"
                    )


def _merge(
    target: dict[str, Any],
    source: Mapping[str, Any],
    prefix: str,
    owners: dict[str, Path],
    file: Path,
) -> None:
    """Merge the tables of one glossary file into the merged glossary.

    Two files may contribute different entries to the same table, for example
    the attributes of a package added to a core type, but no key is defined
    twice.
    """
    for key, value in source.items():
        path = f"{prefix}{key}"
        existing = target.get(key)
        if isinstance(value, dict) and isinstance(existing, dict):
            _merge(existing, value, f"{path}.", owners, file)
        elif key in target:
            raise GlossaryError(
                f"{file.name}: '{path}' is already defined in {owners[path].name}"
            )
        else:
            target[key] = value
            _own(value, path, owners, file)


def _own(value: Any, path: str, owners: dict[str, Path], file: Path) -> None:
    """Record the file which defines a key and every key below it."""
    owners[path] = file
    if isinstance(value, dict):
        for key, item in value.items():
            _own(item, f"{path}.{key}", owners, file)


def _where(path: str, owners: Mapping[str, Path]) -> str:
    """The file and the key of an entry, for an error message."""
    file = owners.get(path)
    return f"{file.name}: {path}" if file else path


def _table(path: str, value: Any, owners: Mapping[str, Path]) -> Mapping[str, Any]:
    """The value of an entry as a table."""
    if not isinstance(value, dict):
        raise GlossaryError(f"{_where(path, owners)}: expected a table")
    return value


def _string(
    path: str, table: Mapping[str, Any], key: str, owners: Mapping[str, Path]
) -> str:
    """One required string of an entry."""
    value = table.get(key)
    if not isinstance(value, str) or not value.strip():
        raise GlossaryError(f"{_where(path, owners)}: '{key}' is missing")
    return value.strip()


def _optional_string(
    path: str, table: Mapping[str, Any], key: str, owners: Mapping[str, Path]
) -> str | None:
    """One optional string of an entry, absent or a string with a value."""
    value = table.get(key)
    if value is None:
        return None
    if not isinstance(value, str) or not value.strip():
        raise GlossaryError(f"{_where(path, owners)}: '{key}' is not a string")
    return value.strip()


def _optional_bool(
    path: str, table: Mapping[str, Any], key: str, owners: Mapping[str, Path]
) -> bool | None:
    """One optional boolean of an entry, absent or `true`/`false`."""
    value = table.get(key)
    if value is None:
        return None
    if not isinstance(value, bool):
        raise GlossaryError(f"{_where(path, owners)}: '{key}' is not a boolean")
    return value


def _string_list(
    path: str, table: Mapping[str, Any], key: str, owners: Mapping[str, Path]
) -> tuple[str, ...]:
    """One optional list of strings of an entry, `values` of a data type."""
    value = table.get(key, [])
    if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
        raise GlossaryError(f"{_where(path, owners)}: '{key}' is not a list of strings")
    return tuple(value)


def _rules(
    path: str, table: Mapping[str, Any], owners: Mapping[str, Path]
) -> tuple[int, ...]:
    """The `rules` of an entry: the numbers of the validation rules it cites.

    The numbers are read as written, not resolved against libsbml here;
    `Glossary.validate_technical` resolves them and reports a number which is
    no rule of libsbml or belongs to a foreign package.
    """
    value = table.get("rules", [])
    if not isinstance(value, list) or not all(
        isinstance(item, int) and not isinstance(item, bool) for item in value
    ):
        raise GlossaryError(
            f"{_where(path, owners)}: 'rules' is not a list of rule numbers"
        )
    seen: set[int] = set()
    for code in value:
        if code in seen:
            raise GlossaryError(
                f"{_where(path, owners)}: the rule {code} is listed twice"
            )
        seen.add(code)
    return tuple(value)


def _known_keys(
    path: str,
    table: Mapping[str, Any],
    allowed: frozenset[str],
    owners: Mapping[str, Path],
) -> None:
    """Reject a key which the format does not define, most likely a typo."""
    unknown = sorted(set(table) - allowed)
    if unknown:
        raise GlossaryError(
            f"{_where(path, owners)}: unknown key {', '.join(unknown)}, "
            f"expected {', '.join(sorted(allowed))}"
        )


def _spec_document(
    key: str, value: Any, path: str, owners: Mapping[str, Path]
) -> SpecDocument:
    """One document of the `specs` table."""
    table = _table(path, value, owners)
    _known_keys(path, table, _SPEC_DOCUMENT_KEYS, owners)
    short = table.get("short")
    return SpecDocument(
        key=key,
        label=_string(path, table, "label", owners),
        citation=_string(path, table, "citation", owners),
        url=_string(path, table, "url", owners),
        short=_string(path, table, "short", owners) if short is not None else key,
    )


def _spec_ref(value: Any, path: str, owners: Mapping[str, Path]) -> SpecRef:
    """The `spec` of an entry."""
    table = _table(path, value, owners)
    _known_keys(path, table, _SPEC_KEYS, owners)
    section = table.get("section")
    if section is not None and not isinstance(section, str):
        raise GlossaryError(f"{_where(path, owners)}: 'section' is not a string")
    return SpecRef(doc=_string(path, table, "doc", owners), section=section)


_ENTRY_KEYS_OF_KIND: Mapping[str, frozenset[str]] = {
    "type": _ENTRY_KEYS,
    "nested": _ATTRIBUTE_KEYS,
    "datatype": _DATATYPE_KEYS,
}


def _entry(
    key: str,
    value: Any,
    path: str,
    owners: Mapping[str, Path],
    *,
    kind: Literal["type", "nested", "datatype"],
) -> Entry:
    """One entry of the glossary, with its attributes when it is a type.

    Args:
        key: the key of the entry, the name of the type, of the field or of the
            data type.
        value: the table of the entry.
        path: the dotted path of the entry, for the error messages.
        owners: the file every key was read from.
        kind: `"type"` for a type, which may carry attributes and related
            types; `"nested"` for an attribute, a link kind or a concept,
            which may state whether it is required and which rules apply to
            it, but carries neither attributes nor related types; `"datatype"`
            for a data type, which may carry related data types and the closed
            set of `values` it takes, but neither attributes nor rules.
    """
    table = _table(path, value, owners)
    _known_keys(path, table, _ENTRY_KEYS_OF_KIND[kind], owners)
    summary = _string(path, table, "summary", owners)
    if summary.endswith("."):
        raise GlossaryError(
            f"{_where(path, owners)}: the summary ends with a period, it is one "
            f"sentence shown as a tooltip"
        )
    related = table.get("related", [])
    if not isinstance(related, list) or not all(
        isinstance(name, str) for name in related
    ):
        raise GlossaryError(f"{_where(path, owners)}: 'related' is not a list of names")
    spec = table.get("spec")
    attributes = table.get("attributes", {})
    required = (
        _optional_bool(path, table, "required", owners) if kind == "nested" else None
    )
    default = (
        _optional_string(path, table, "default", owners) if kind == "nested" else None
    )
    if default is not None and default.endswith("."):
        raise GlossaryError(
            f"{_where(path, owners)}: the default ends with a period, it is one clause"
        )
    if default is not None and required is not False:
        raise GlossaryError(
            f"{_where(path, owners)}: 'default' is given without 'required = false'"
        )
    return Entry(
        key=key,
        label=_string(path, table, "label", owners),
        summary=summary,
        description=_string(path, table, "description", owners),
        package=str(table.get("package", "core")),
        spec=None if spec is None else _spec_ref(spec, f"{path}.spec", owners),
        type=_optional_string(path, table, "type", owners),
        related=tuple(related),
        attributes={
            name: _entry(
                name, attribute, f"{path}.attributes.{name}", owners, kind="nested"
            )
            for name, attribute in _table(
                f"{path}.attributes", attributes, owners
            ).items()
        },
        required=required,
        default=default,
        rules=_rules(path, table, owners) if kind in ("type", "nested") else (),
        values=_string_list(path, table, "values", owners)
        if kind == "datatype"
        else (),
    )
