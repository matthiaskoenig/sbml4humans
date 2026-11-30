"""Release discovery preserves immutable sources and promotes complete catalogs only."""

import hashlib
import json
from pathlib import Path

import pytest

from tools import refresh_catalog as catalog


def setup_catalog(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, rows: list[dict]
) -> Path:
    """Use a private public directory and keep parsing separate from discovery tests."""
    public = tmp_path / "frontend/public"
    (public / "data").mkdir(parents=True)
    registry = public / "data/repositories.json"
    registry.write_text(json.dumps(rows))
    index = public / "data/examples.json"
    index.write_text('{"examples": [], "sources": {}}')
    prettier = tmp_path / "frontend/node_modules/.bin/prettier"
    prettier.parent.mkdir(parents=True)
    prettier.touch()
    for key, value in {
        "ROOT": tmp_path,
        "PUBLIC": public,
        "INDEX": index,
        "REGISTRY": registry,
    }.items():
        monkeypatch.setattr(catalog, key, value)
    monkeypatch.setattr(catalog.subprocess, "check_output", lambda *a, **kw: "[]")
    monkeypatch.setattr(catalog.subprocess, "run", lambda *a, **kw: None)
    return registry


def test_tagged_model_uses_an_immutable_commit_and_generates_defaults(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A URL/category registration plus a model path needs no API at runtime."""
    registry = setup_catalog(
        tmp_path,
        monkeypatch,
        [
            {
                "repository": "https://github.com/example/tissue-model",
                "category": "tissue",
                "modelPath": "models/model.xml",
            }
        ],
    )
    revision = "a" * 40
    source = f"https://raw.githubusercontent.com/example/tissue-model/{revision}/models/model.xml"
    body = b"<sbml/>"

    def download(url: str, limit: int = catalog.LIMIT) -> bytes:
        if url.endswith("releases/latest"):
            return json.dumps(
                {
                    "tag_name": "v2",
                    "html_url": "https://github.com/example/tissue-model/releases/tag/v2",
                    "assets": [],
                }
            ).encode()
        if "/commits/" in url:
            return json.dumps({"sha": revision}).encode()
        if url.endswith("README.md"):
            return b"Models are licensed CC BY-SA 4.0"
        assert url == source
        return body

    monkeypatch.setattr(catalog, "download", download)
    assert catalog.update()
    row = json.loads(registry.read_text())[0]
    assert row["id"] == "tissue-model"
    assert row["title"] == "Tissue"
    assert row["packages"] == []
    assert row["release"]["assets"][0]["url"] == source
    mirror = json.loads(catalog.INDEX.read_text())["sources"][source]
    assert mirror["sha256"] == hashlib.sha256(body).hexdigest()
    assert (catalog.PUBLIC / mirror["asset"]).read_bytes() == body


def test_one_unavailable_repository_does_not_publish_a_partial_refresh(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Earlier successful downloads remain staged when a later release fails."""
    registry = setup_catalog(
        tmp_path,
        monkeypatch,
        [
            {
                "repository": f"https://github.com/example/{name}-model",
                "category": "pbpk",
            }
            for name in ["first", "second"]
        ],
    )
    original = registry.read_bytes()

    def download(url: str, limit: int = catalog.LIMIT) -> bytes:
        if "second-model" in url:
            raise ValueError("The second release is unavailable")
        if url.endswith("releases/latest"):
            return json.dumps(
                {
                    "tag_name": "v2",
                    "html_url": "https://github.com/example/first-model/releases/tag/v2",
                    "assets": [
                        {
                            "name": "model.omex",
                            "size": 4,
                            "browser_download_url": "https://github.com/example/first-model/releases/download/v2/model.omex",
                        }
                    ],
                }
            ).encode()
        if url.endswith("README.md"):
            return b"Models are licensed CC BY-SA 4.0"
        return b"OMEX"

    monkeypatch.setattr(catalog, "download", download)
    with pytest.raises(ValueError, match="second release"):
        catalog.update()
    assert registry.read_bytes() == original
    assert not (catalog.PUBLIC / "data/models").exists()
    assert json.loads(catalog.INDEX.read_text())["sources"] == {}
