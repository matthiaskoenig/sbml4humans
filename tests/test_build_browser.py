"""Check the reproducibility of the patched Antimony source input."""

import hashlib
import subprocess
from pathlib import Path

import pytest

from scripts import build_browser


@pytest.mark.parametrize("checksum", [None, "wrong"])
def test_antimony_patch_requires_its_pinned_checksum(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, checksum: str | None
) -> None:
    """Reject absent and mismatched patch hashes."""
    monkeypatch.setattr(build_browser, "ROOT", tmp_path)
    (tmp_path / "antimony.patch").write_text("patch contents\n")
    pin = {"patch": "antimony.patch"}
    if checksum is not None:
        pin["patchSha256"] = checksum
    with pytest.raises(ValueError, match="Antimony patch"):
        build_browser.antimony_patch(pin)


def test_antimony_overlay_reuses_verified_archived_source(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Apply the patch outside the checkout and detect changes on cache reuse."""
    monkeypatch.setattr(build_browser, "ROOT", tmp_path)
    checkout = tmp_path / "antimony"
    checkout.mkdir()
    source = checkout / "typex.cpp"
    source.write_text("original\n")
    subprocess.run(["git", "init", "-q"], cwd=checkout, check=True)
    subprocess.run(["git", "add", "typex.cpp"], cwd=checkout, check=True)
    subprocess.run(
        [
            "git",
            "-c",
            "user.name=Build Test",
            "-c",
            "user.email=test@example.org",
            "commit",
            "-qm",
            "Original source",
        ],
        cwd=checkout,
        check=True,
    )
    revision = subprocess.check_output(
        ["git", "rev-parse", "HEAD"], cwd=checkout, text=True
    ).strip()
    (checkout / "untracked.cpp").write_text("outside the pin\n")
    patch = tmp_path / "antimony.patch"
    patch.write_text(
        "diff --git a/typex.cpp b/typex.cpp\n"
        "--- a/typex.cpp\n"
        "+++ b/typex.cpp\n"
        "@@ -1 +1 @@\n"
        "-original\n"
        "+patched\n"
    )
    pin = {
        "revision": revision,
        "patch": patch.name,
        "patchSha256": hashlib.sha256(patch.read_bytes()).hexdigest(),
    }
    assert build_browser.antimony_patch(pin) == patch
    overlay = build_browser.antimony_source(checkout, pin, patch)
    patched = overlay / source.name
    assert patched.read_text() == "patched\n"
    assert source.read_text() == "original\n"
    assert not (overlay / "untracked.cpp").exists()
    assert build_browser.antimony_source(checkout, pin, patch) == overlay

    patched.write_text("local changes\n")
    with pytest.raises(
        RuntimeError, match="cached Antimony source overlay is modified"
    ):
        build_browser.antimony_source(checkout, pin, patch)
    assert patched.read_text() == "local changes\n"
