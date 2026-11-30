"""Complete-model conversion of Rust-admitted SBML sources to Antimony."""

import importlib
import json
import posixpath
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import NotRequired, Protocol, TypedDict, cast
from urllib.parse import unquote, urlsplit


COMP = "http://www.sbml.org/sbml/level3/version1/comp/version1"


class SourceDocument(TypedDict):
    """One original XML document admitted by the native source reader."""

    location: str
    xml: str


class SourceBundle(TypedDict):
    """The selected model and its admitted companion documents."""

    location: str
    documents: list[SourceDocument]
    modelId: NotRequired[str | None]


class Converter(Protocol):
    """The small official libAntimony interface used inside an isolated export job."""

    def loadSBMLFile(self, path: str) -> int:
        """Load the selected SBML file and its confined companions."""
        ...

    def getAntimonyString(self, module: str | None) -> str:
        """Write all modules or the named module and its dependencies."""
        ...

    def getModuleNames(self) -> list[str]:
        """Return exact imported module identities."""
        ...

    def getCompSBMLString(self, module: str) -> str:
        """Make the named module the root of a hierarchical SBML document."""
        ...

    def loadSBMLString(self, content: str) -> int:
        """Load a confined model produced by this converter."""
        ...

    def getWarnings(self) -> str:
        """Describe constructs the converter cannot represent."""
        ...

    def clearPreviousLoads(self) -> None:
        """Clear the converter's model state."""
        ...

    def freeAll(self) -> None:
        """Release allocated converter output."""
        ...


def _companion(location: str, source: str) -> str:
    """Resolve only relative archive locations; no filesystem or network fallback."""
    uri = urlsplit(source)
    path = unquote(uri.path)
    if uri.scheme or uri.netloc or uri.query or uri.fragment or path.startswith("/"):
        raise ValueError("Antimony requires an admitted relative comp source.")
    normalized = posixpath.normpath(
        posixpath.join(posixpath.dirname(location.removeprefix("./")), path)
    )
    if normalized == ".." or normalized.startswith("../") or "\\" in normalized:
        raise ValueError("The comp source leaves the admitted source.")
    return f"./{normalized}"


def convert(content: str) -> str:
    """Convert an admitted bundle without allowing libAntimony to discover other files.

    The caller runs under the existing export worker's memory and time limits.
    Every comp source is rebound to a numbered private file from the admitted
    bundle before the converter can open it. Original model structure is retained.
    """
    bundle = cast(SourceBundle, json.loads(content))
    converter = cast(Converter, importlib.import_module("antimony"))
    with tempfile.TemporaryDirectory(prefix="antimony-source-") as temporary:
        directory = Path(temporary)
        paths = {
            document["location"]: directory / f"{number}.xml"
            for number, document in enumerate(bundle["documents"])
        }
        for document in bundle["documents"]:
            xml = document["xml"]
            if "<!DOCTYPE" in xml or "<!ENTITY" in xml:
                raise ValueError(
                    "DTD declarations are not supported by this converter."
                )
            root = ET.fromstring(xml)
            if root.tag.startswith("{"):
                ET.register_namespace("", root.tag[1:].split("}", 1)[0])
            ET.register_namespace("comp", COMP)
            for external in root.iter(f"{{{COMP}}}externalModelDefinition"):
                attribute = f"{{{COMP}}}source"
                source = external.get(attribute)
                if source is None:
                    raise ValueError("The comp source is missing.")
                target = paths.get(_companion(document["location"], source))
                if target is None:
                    raise ValueError("The comp source was not admitted.")
                external.set(attribute, str(target))
            ET.ElementTree(root).write(
                paths[document["location"]], encoding="utf-8", xml_declaration=True
            )
        converter.clearPreviousLoads()
        try:
            if converter.loadSBMLFile(str(paths[bundle["location"]])) < 0:
                raise ValueError("Antimony could not convert this model.")
            first_warnings = converter.getWarnings() or ""
            model_id = bundle.get("modelId")
            if model_id:
                if model_id not in converter.getModuleNames():
                    raise ValueError(
                        "Antimony cannot identify the selected model definition."
                    )
                scoped = converter.getCompSBMLString(model_id)
                selected = ET.fromstring(scoped)
                namespace = selected.tag[1:].split("}", 1)[0]
                root_model = selected.find(f"{{{namespace}}}model")
                if root_model is None or root_model.get("id") != model_id:
                    raise ValueError(
                        "Antimony did not preserve the selected model identity."
                    )
                allowed = {str(path) for path in paths.values()}
                for external in selected.iter(f"{{{COMP}}}externalModelDefinition"):
                    if external.get(f"{{{COMP}}}source") not in allowed:
                        raise ValueError(
                            "The selected model references a source outside the admitted bundle."
                        )
                converter.clearPreviousLoads()
                if converter.loadSBMLString(scoped) < 0:
                    raise ValueError(
                        "Antimony could not convert the selected model definition."
                    )
            text = converter.getAntimonyString(None)
            if not text:
                raise ValueError("Antimony produced no model.")
            warnings = (
                "\n".join(
                    dict.fromkeys([first_warnings, converter.getWarnings() or ""])
                )
                .strip()
                .replace(temporary, "<source>")
            )
            if warnings:
                text = (
                    "// Antimony conversion warnings:\n"
                    + "\n".join(f"// {line}" for line in warnings.splitlines())
                    + "\n\n"
                    + text
                )
            return text
        finally:
            converter.clearPreviousLoads()
            converter.freeAll()
