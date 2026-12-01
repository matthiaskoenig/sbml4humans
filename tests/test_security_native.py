"""Check that browser provenance identifies the tested core libSBML release."""

from pathlib import Path

import pytest

from scripts import security_native


def test_native_prepare_checks_the_libsbml_base_release(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Accept browser build metadata while requiring the same base release."""
    scripts = tmp_path / "scripts"
    scripts.mkdir()
    (scripts / "build-libsbml.sh").write_text("VERSION=v5.21.2\n")
    monkeypatch.setattr(security_native, "checkout", lambda *args: None)
    monkeypatch.setattr(
        security_native, "libsbml_pin", lambda: {"version": "5.21.2+distrib-cv"}
    )
    security_native.prepare(tmp_path)

    monkeypatch.setattr(
        security_native, "libsbml_pin", lambda: {"version": "5.21.1+distrib-cv"}
    )
    with pytest.raises(ValueError, match="inventory is stale"):
        security_native.prepare(tmp_path)
