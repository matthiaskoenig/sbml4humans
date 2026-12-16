"""The complete ODE snapshot keeps original, pinned SBML available without a provider."""

import gzip
import hashlib
import json
from pathlib import Path

import pytest

from scripts import sync_biomodels as catalog


def test_frozen_catalog_is_complete_bounded_and_preserves_every_original() -> None:
    """Every supported entry resolves locally and retains the original source checksum."""
    index = catalog.PUBLIC / "data/biomodels.json"
    assert index.stat().st_size < 2 * 1024 * 1024
    snapshot = json.loads(index.read_text())
    source = json.loads((catalog.ROOT / "biomodels-source.json").read_text())
    assert snapshot["query"] == source["query"]
    models = snapshot["models"]
    assert len(models) > 1000
    ids = [model["id"] for model in models]
    assert ids == sorted(set(ids))
    assert "BIOMD0000000206" in ids
    assert any(identifier > "BIOMD0000001000" for identifier in ids)
    for model in models:
        assert model["curation"] == "curated"
        if model["id"] in source["sourceOnly"]:
            assert not model["files"]
        if not model["files"]:
            assert "asset" not in model
            continue
        asset = model["asset"]
        assert asset.startswith("data/models/biomodels/")
        assert asset.endswith(".bin")
        path = (catalog.PUBLIC / asset).resolve()
        assert path.is_relative_to(catalog.PUBLIC.resolve())
        assert hashlib.sha256(path.read_bytes()).hexdigest() == model["sha256"]
        with gzip.open(path) as compressed:
            original = compressed.read(catalog.LIMIT + 1)
        assert len(original) <= catalog.LIMIT
        assert hashlib.sha256(original).hexdigest() == model["sourceSha256"]
        assert model["filename"].endswith(".gz")
        assert model["files"][0]["size"] == len(original)
        assert (
            f"/{model['id']}.{model['revision']}?filename=" in model["files"][0]["url"]
        )


def test_discovery_rejects_an_incomplete_provider_result(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A provider outage after the first page must not publish the first 50 again."""
    replies = iter(
        [
            {
                "models": [{"id": f"BIOMD{i:010}"} for i in range(1, 51)],
                "matches": 1019,
            },
            {"models": [], "matches": 1019},
        ]
    )
    monkeypatch.setattr(
        catalog, "download", lambda *a: json.dumps(next(replies)).encode()
    )
    with pytest.raises(ValueError, match="incomplete curated ODE catalog"):
        catalog.curated_models("curated ODE")


def test_refresh_rejects_a_changed_pinned_manifest(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Unreviewed source revisions cannot silently replace the mirrored models."""
    selected = tmp_path / "selection.json"
    selected.write_text('{"entries": []}')
    monkeypatch.setattr(catalog, "PUBLIC", tmp_path / "public")
    with pytest.raises(ValueError, match="selection checksum differs"):
        catalog.sync(None, None, selected)
    assert not catalog.PUBLIC.exists()
