"""Portable report safety and source ownership, independent of the UI build."""

import base64
import gzip
import io
import json
from pathlib import Path
from zipfile import ZipFile

import pytest

from sbml4humans import report, show, viewer


@pytest.fixture(autouse=True)
def application(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Use a tiny application template to inspect the exact report payload."""
    package = tmp_path / "package"
    (package / "resources").mkdir(parents=True)
    (package / "resources/portable.html").write_text(viewer.MARKER)
    monkeypatch.setattr(viewer, "files", lambda _name: package)


def payload(path: Path) -> tuple[str, bytes]:
    """Decode the report's actual compressed model payload."""
    value = json.loads(path.read_text())
    return value["name"], gzip.decompress(base64.b64decode(value["content"]))


def test_report_contains_exact_original_bytes(tmp_path: Path) -> None:
    """The report embeds bytes without semantic processing or a local server."""
    source = tmp_path / "model.cellml"
    content = b"<model>\xc3\xa4</model>"
    source.write_bytes(content)
    destination = report(source)
    assert destination == tmp_path / "model.html"
    assert payload(destination) == (source.name, content)
    assert destination.stat().st_mode & 0o777 == 0o600
    assert source.read_bytes() == content


def test_filename_cannot_close_an_embedded_script(tmp_path: Path) -> None:
    """Names are escaped as inert JSON even when they contain HTML."""
    source = tmp_path / "<script>.xml"
    source.write_text("<sbml/>")
    destination = report(source)
    assert "<script>" not in destination.read_text()
    assert payload(destination)[0] == source.name


def test_companions_are_explicit_and_have_a_master_manifest(tmp_path: Path) -> None:
    """A loose model bundle carries only admitted explicit files and a valid manifest."""
    source = tmp_path / "root.xml"
    source.write_text("root")
    companion = tmp_path / "models/child.xml"
    companion.parent.mkdir()
    companion.write_text("child")
    (tmp_path / "secret.txt").write_text("private")
    name, content = payload(report(source, companions=[companion, companion]))
    assert name == "root.omex"
    with ZipFile(io.BytesIO(content)) as archive:
        assert set(archive.namelist()) == {
            "root.xml",
            "models/child.xml",
            "manifest.xml",
        }
        assert b'master="true"' in archive.read("manifest.xml")
        assert b"secret" not in b"".join(
            archive.read(name) for name in archive.namelist()
        )


def test_companions_cannot_escape_through_symlinks(tmp_path: Path) -> None:
    """A symlink cannot smuggle a file outside the chosen source directory."""
    directory = tmp_path / "model"
    directory.mkdir()
    source = directory / "root.xml"
    source.write_text("root")
    outside = tmp_path / "private.xml"
    outside.write_text("private")
    link = directory / "linked.xml"
    link.symlink_to(outside)
    with pytest.raises(ValueError, match="inside the source directory"):
        report(source, companions=[link])
    assert not source.with_suffix(".html").exists()


def test_source_and_total_bundle_are_bounded(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Both a single source and the sum of explicit companions have a byte ceiling."""
    monkeypatch.setattr(viewer, "MAX_SOURCE_BYTES", 8)
    source = tmp_path / "root.xml"
    source.write_bytes(b"123456789")
    with pytest.raises(ValueError, match="100 MB"):
        report(source)
    source.write_bytes(b"12345")
    companion = tmp_path / "child.xml"
    companion.write_bytes(b"12345")
    with pytest.raises(ValueError, match="bundle exceeds"):
        report(source, companions=[companion])


def test_companion_archive_overhead_is_bounded(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Manifest and ZIP metadata must fit even when source bytes fit the budget."""
    monkeypatch.setattr(viewer, "MAX_SOURCE_BYTES", 16)
    source = tmp_path / "root.xml"
    source.write_bytes(b"root")
    companion = tmp_path / "child.xml"
    companion.write_bytes(b"child")
    with pytest.raises(ValueError, match="archive exceeds"):
        report(source, companions=[companion])


def test_show_opens_a_file_without_starting_a_server(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The only browser launch uses the newly created file URI."""
    opened: list[str] = []
    monkeypatch.setattr(viewer.webbrowser, "open", opened.append)
    source = tmp_path / "root.xml"
    source.write_text("<sbml/>")
    output = show(source)
    assert opened == [output.as_uri()]
    show(source, open_browser=False)
    assert opened == [output.as_uri()]


def test_destination_cannot_replace_source(tmp_path: Path) -> None:
    """An explicit output equal to its source is refused before writing."""
    source = tmp_path / "model.xml"
    source.write_text("<sbml/>")
    with pytest.raises(ValueError, match="differ"):
        report(source, source)
    assert source.read_text() == "<sbml/>"
