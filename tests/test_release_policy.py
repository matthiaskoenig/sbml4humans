"""Exercise release metadata and protected-branch ancestry before publishing."""

import json
import subprocess
from pathlib import Path

import pytest

from scripts.check_release import check


def command(root: Path, *args: str) -> None:
    """Run Git against an isolated test repository."""
    subprocess.run(["git", *args], cwd=root, check=True, capture_output=True)


def test_release_policy(tmp_path: Path) -> None:
    """Reject wrong versions and unmerged commits while admitting a reviewed release."""
    (tmp_path / "python/sbml4humans").mkdir(parents=True)
    (tmp_path / "python/sbml4humans/__init__.py").write_text('__version__ = "1.2.3"\n')
    (tmp_path / "frontend").mkdir()
    (tmp_path / "frontend/package.json").write_text(json.dumps({"version": "1.2.3"}))
    (tmp_path / "release-notes").mkdir()
    (tmp_path / "release-notes/1.2.3.md").write_text("Release notes\n")
    command(tmp_path, "init")
    command(tmp_path, "config", "user.name", "Release Test")
    command(tmp_path, "config", "user.email", "test@example.org")
    command(tmp_path, "add", ".")
    command(tmp_path, "commit", "-m", "Release metadata")
    command(tmp_path, "update-ref", "refs/remotes/origin/develop", "HEAD")
    check("1.2.3", tmp_path)
    for tag in ["v1.2.3", "1.2.4", "1.2.3-rc.1", "01.2.3"]:
        with pytest.raises(ValueError):
            check(tag, tmp_path)
    (tmp_path / "frontend/package.json").write_text(json.dumps({"version": "1.2.4"}))
    with pytest.raises(ValueError):
        check("1.2.3", tmp_path)
    command(tmp_path, "checkout", "--", "frontend/package.json")
    (tmp_path / "release-notes/1.2.3.md").unlink()
    with pytest.raises(ValueError):
        check("1.2.3", tmp_path)
    command(tmp_path, "checkout", "--", "release-notes/1.2.3.md")
    command(tmp_path, "commit", "--allow-empty", "-m", "Not reviewed")
    with pytest.raises(subprocess.CalledProcessError):
        check("1.2.3", tmp_path)
