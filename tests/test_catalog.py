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
    assert mirror["license"] == "https://creativecommons.org/licenses/by-sa/4.0/"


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


@pytest.mark.parametrize(
    ("readme", "license"),
    [
        (
            "## License\n\n* Source Code: [LGPLv3](http://opensource.org/licenses/LGPL-3.0)\n"
            "* Models: [CC BY-SA 4.0](http://creativecommons.org/licenses/by-sa/4.0/)\n",
            "https://creativecommons.org/licenses/by-sa/4.0/",
        ),
        (
            "## License\n\n* Models: [MIT](https://opensource.org/license/mit), see `mit.txt`\n"
            "* Documentation: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)\n",
            "https://opensource.org/license/mit",
        ),
        ("* Source Code: MIT\n* Models: [CC BY-NC 4.0](https://example.org)\n", None),
        (
            "* Models: [CC BY-SA 4.0 or later]\n",
            "https://creativecommons.org/licenses/by-sa/4.0/",
        ),
        ("* Models: [CC BY-SA 4.0-NC]\n", None),
        ("* Models: submitted elsewhere\n", None),
    ],
)
def test_only_the_models_line_names_the_redistribution_license(
    readme: str, license: str | None
) -> None:
    """The license of the Models line decides; a license of another line does not count."""
    assert catalog.redistribution_license(readme) == license


def test_add_biomodel_preserves_original_bytes_and_records_provenance(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Bundled ODE examples retain the provider's source checksum and license."""
    setup_catalog(tmp_path, monkeypatch, [])
    identifier = "BIOMD0000000206"
    name = f"{identifier}_url.xml"
    body = b"<sbml>https://creativecommons.org/publicdomain/zero/1.0/</sbml>"
    source = f"{catalog.BIOMODELS}/model/download/{identifier}?filename={name}"
    metadata = {
        "publicationId": identifier,
        "name": "Wolf2000_Glycolytic_Oscillations",
        "curationStatus": "CURATED",
        "modellingApproach": {"name": "ordinary differential equation model"},
        "files": {
            "main": [
                {
                    "name": name,
                    "fileSize": str(len(body)),
                    "sha256sum": hashlib.sha256(body).hexdigest(),
                }
            ]
        },
    }

    def download(url: str, limit: int = catalog.LIMIT) -> bytes:
        if url.endswith("?format=json"):
            return json.dumps(metadata).encode()
        assert url == source
        return body

    monkeypatch.setattr(catalog, "download", download)
    catalog.add_biomodel(identifier)
    catalog.add_biomodel(identifier)
    index = json.loads(catalog.INDEX.read_text())
    assert len(index["examples"]) == 1
    entry = index["examples"][0]
    assert entry["id"] == identifier
    assert (catalog.PUBLIC / entry["asset"]).read_bytes() == body
    assert entry["sha256"] == metadata["files"]["main"][0]["sha256sum"]
    assert index["sources"][source]["asset"] == entry["asset"]
    assert entry["license"] == "https://creativecommons.org/publicdomain/zero/1.0/"

    original = catalog.INDEX.read_bytes()
    metadata["files"]["main"][0]["sha256sum"] = "0" * 64
    with pytest.raises(ValueError, match="published checksum"):
        catalog.add_biomodel(identifier)
    assert catalog.INDEX.read_bytes() == original
    assert (catalog.PUBLIC / entry["asset"]).read_bytes() == body


@pytest.mark.parametrize(
    "field,value",
    [
        ("publicationId", "BIOMD0000000001"),
        ("curationStatus", "NON_CURATED"),
        ("modellingApproach", {"name": "constraint-based model"}),
    ],
)
def test_add_biomodel_rejects_unrelated_or_non_ode_records(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, field: str, value: object
) -> None:
    """Only the requested curated ODE model can enter the bundled catalog."""
    setup_catalog(tmp_path, monkeypatch, [])
    metadata = {
        "publicationId": "BIOMD0000000206",
        "curationStatus": "CURATED",
        "modellingApproach": {"name": "ordinary differential equation model"},
    }
    metadata[field] = value
    monkeypatch.setattr(catalog, "download", lambda *a: json.dumps(metadata).encode())
    with pytest.raises(ValueError, match="requested curated ODE model"):
        catalog.add_biomodel("BIOMD0000000206")
    assert json.loads(catalog.INDEX.read_text())["examples"] == []
