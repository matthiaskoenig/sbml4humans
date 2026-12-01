"""Translate between the dotted TOML paths and the keys used by the report."""

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class EntryKey:
    """An entry in one glossary section, optionally an attribute of a type."""

    section: str
    name: str
    attribute: str | None = None

    @property
    def path(self) -> str:
        """The key the report uses to look up this entry in the details."""
        base = f"{self.section}/{self.name}"
        return base if self.attribute is None else f"{base}/{self.attribute}"

    @property
    def dotted(self) -> str:
        """The TOML path used in diagnostics."""
        base = f"{self.section}.{self.name}"
        return base if self.attribute is None else f"{base}.attributes.{self.attribute}"
