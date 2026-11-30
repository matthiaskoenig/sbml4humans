"""Write the bundled browser application and explicitly supplied model into one HTML file."""

import base64
import gzip
import io
import json
import os
import tempfile
import webbrowser
from collections.abc import Iterable
from importlib.resources import files
from pathlib import Path
from xml.sax.saxutils import quoteattr
from zipfile import ZIP_DEFLATED, ZipFile


MAX_SOURCE_BYTES = 100 * 1024 * 1024
MARKER = "__SBML4HUMANS_SOURCE__"


def _read(path: Path) -> bytes:
    """Read a regular file within the browser source budget."""
    if not path.is_file():
        raise ValueError(f"The source is not a regular file: {path}")
    with path.open("rb") as stream:
        content = stream.read(MAX_SOURCE_BYTES + 1)
    if len(content) > MAX_SOURCE_BYTES:
        raise ValueError("The source exceeds the 100 MB browser limit.")
    return content


def _source(
    path: Path, companions: Iterable[str | os.PathLike[str]]
) -> tuple[str, bytes]:
    """Bundle only explicitly named companions, confined to the source directory."""
    content = _read(path)
    extra = list(companions)
    if not extra:
        return path.name, content
    root = path.parent.resolve()
    selected = {path.name: content}
    total = len(content)
    for item in extra:
        candidate = Path(item).resolve()
        try:
            relative = candidate.relative_to(root)
        except ValueError as error:
            raise ValueError(
                "Every companion must be inside the source directory."
            ) from error
        if str(relative) in selected:
            continue
        data = _read(candidate)
        total += len(data)
        if total > MAX_SOURCE_BYTES or len(selected) >= 999:
            raise ValueError("The companion bundle exceeds the browser source budget.")
        selected[relative.as_posix()] = data
    output = io.BytesIO()
    with ZipFile(output, "w", ZIP_DEFLATED) as archive:
        declarations = [
            '<content location="." format="http://identifiers.org/combine.specifications/omex"/>'
        ]
        for name, data in selected.items():
            archive.writestr(name, data)
            kind = "cellml" if name.endswith((".cellml", ".cellml.gz")) else "sbml"
            master = ' master="true"' if name == path.name else ""
            declarations.append(
                f'<content location={quoteattr(name)} format="http://identifiers.org/combine.specifications/{kind}"{master}/>'
            )
        archive.writestr(
            "manifest.xml",
            '<omexManifest xmlns="http://identifiers.org/combine.specifications/omex-manifest">'
            + "".join(declarations)
            + "</omexManifest>",
        )
    data = output.getvalue()
    if len(data) > MAX_SOURCE_BYTES:
        raise ValueError("The companion archive exceeds the browser source budget.")
    return path.stem + ".omex", data


def report(
    source: str | os.PathLike[str],
    output: str | os.PathLike[str] | None = None,
    *,
    companions: Iterable[str | os.PathLike[str]] = (),
) -> Path:
    """Create a standalone HTML report containing the complete browser application.

    Args:
        source: SBML, CellML, gzip or COMBINE archive to explore.
        output: Destination HTML file. Defaults to the source with an HTML suffix.
        companions: Explicit companion files for a loose comp model. All must be
            inside the source directory. Prefer a COMBINE archive for sharing.

    Returns:
        Absolute path of the written report. Model processing runs in the browser.
    """
    path = Path(source).expanduser().resolve()
    destination = (
        Path(output).expanduser().absolute() if output else path.with_suffix(".html")
    )
    if destination == path:
        raise ValueError("The report destination must differ from the source.")
    name, content = _source(path, companions)
    template = files("sbml4humans").joinpath("resources/portable.html")
    if not template.is_file():
        raise RuntimeError(
            "The portable application is missing. Build with npm run build:package in frontend/."
        )
    payload = json.dumps(
        {
            "name": name,
            "content": base64.b64encode(gzip.compress(content, mtime=0)).decode(
                "ascii"
            ),
        }
    ).replace("<", "\\u003c")
    html = template.read_text(encoding="utf-8")
    if html.count(MARKER) != 1:
        raise RuntimeError("The portable application template is invalid.")
    destination.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(
        prefix=".sbml4humans-", suffix=".html", dir=destination.parent
    )
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
            stream.write(html.replace(MARKER, payload))
        os.replace(temporary, destination)
    finally:
        Path(temporary).unlink(missing_ok=True)
    return destination


def show(
    source: str | os.PathLike[str],
    output: str | os.PathLike[str] | None = None,
    *,
    companions: Iterable[str | os.PathLike[str]] = (),
    open_browser: bool = True,
) -> Path:
    """Create a portable report and optionally open it in the default browser."""
    destination = report(source, output, companions=companions)
    if open_browser:
        webbrowser.open(destination.as_uri())
    return destination
