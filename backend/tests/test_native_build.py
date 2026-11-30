"""Check failures at the native artifact boundary without compiling a runtime."""

import importlib.util
import json
import shutil
import subprocess
import sys
import zipfile
from contextlib import nullcontext
from pathlib import Path
from types import ModuleType

import pytest


@pytest.fixture(autouse=True)
def _cache(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Keep all build cache writes inside the test directory."""
    monkeypatch.setenv("SBML4HUMANS_BUILD_CACHE", str(tmp_path / "cache"))


def _builder(path: Path | None = None) -> ModuleType:
    """Load the same standalone helper used by isolated build hooks."""
    spec = importlib.util.spec_from_file_location(
        "native_build_test", path or Path(__file__).parents[1] / "build_native.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_changing_only_the_cpp_pin_invalidates_a_cached_runtime(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A C++ security update cannot reuse a wheel cached under unchanged Rust source."""
    builder = _builder()
    monkeypatch.delenv("SBML4HUMANS_NATIVE_WHEEL", raising=False)
    source = tmp_path / "core"
    source.mkdir()
    monkeypatch.setenv("SBML4HUMANS_CORE_SOURCE", str(source))
    pin = tmp_path / "native-source.json"
    pin.write_text(json.dumps({"revision": "a" * 40}))
    monkeypatch.setattr(builder, "PIN_PATH", pin)
    monkeypatch.setattr(builder, "__file__", str(tmp_path / "build_native.py"))
    library = tmp_path / "libsbml-source.json"
    library.write_text(json.dumps({"revision": "b" * 40}))
    locking = ModuleType("filelock")
    monkeypatch.setattr(
        locking, "FileLock", lambda *args, **kwargs: nullcontext(), raising=False
    )
    monkeypatch.setitem(sys.modules, "filelock", locking)
    builds: list[Path] = []

    def compile_wheel(source: Path, output: Path, pin: dict) -> Path:
        builds.append(output)
        output.mkdir(parents=True, exist_ok=True)
        wheel = output / "sbml4humans_core-fixture.whl"
        wheel.write_bytes(b"fixture")
        return wheel

    monkeypatch.setattr(builder, "build_core", compile_wheel)
    monkeypatch.setattr(builder, "payload", lambda wheel, pin: (wheel, "abi3"))
    first = builder.runtime()
    assert builder.runtime() == first
    assert len(builds) == 1
    library.write_text(json.dumps({"revision": "c" * 40}))
    assert builder.runtime() != first
    assert len(builds) == 2


def test_an_incompatible_native_wheel_is_rejected_before_import(tmp_path: Path) -> None:
    """An artifact for another OS cannot enter the application bundle."""
    platform = "win_amd64" if sys.platform != "win32" else "manylinux_2_38_x86_64"
    wheel = tmp_path / f"sbml4humans_core-0.1.0-cp312-abi3-{platform}.whl"
    with pytest.raises(RuntimeError, match="incompatible with this host"):
        _builder().payload(wheel, {"revision": "expected"})


def test_the_runtime_requires_abi3(tmp_path: Path) -> None:
    """A pure Python artifact cannot impersonate the required native runtime."""
    wheel = tmp_path / "sbml4humans_core-0.1.0-py3-none-any.whl"
    with zipfile.ZipFile(wheel, "w"):
        pass
    with pytest.raises(RuntimeError, match="ABI3 wheel"):
        _builder().payload(wheel, {"revision": "expected"})


def test_native_archive_paths_cannot_escape_the_cache(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Reject parent traversal before writing any files outside staging."""
    monkeypatch.setenv("SBML4HUMANS_BUILD_CACHE", str(tmp_path / "cache"))
    from packaging.tags import sys_tags

    platform = next(tag.platform for tag in sys_tags() if tag.abi == "abi3")
    wheel = tmp_path / f"sbml4humans_core-0.1.0-cp312-abi3-{platform}.whl"
    with zipfile.ZipFile(wheel, "w") as archive:
        archive.writestr("../escaped", "bad")
    with pytest.raises(RuntimeError, match="Invalid path"):
        _builder().payload(wheel, {"revision": "expected"})
    assert not (tmp_path / "escaped").exists()


def test_broken_native_import_reports_its_cause(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Missing libraries produce an installation error with the native cause."""
    monkeypatch.setenv("SBML4HUMANS_BUILD_CACHE", str(tmp_path / "cache"))
    from packaging.tags import sys_tags

    platform = next(tag.platform for tag in sys_tags() if tag.abi == "abi3")
    wheel = tmp_path / f"sbml4humans_core-0.1.0-cp312-abi3-{platform}.whl"
    with zipfile.ZipFile(wheel, "w") as archive:
        archive.writestr(
            "sbml4humans_core/__init__.py",
            "raise ImportError('missing native library')",
        )
    with pytest.raises(RuntimeError, match="missing native library"):
        _builder().payload(wheel, {"revision": "expected"})


def _git(repo: Path, *args: str) -> str:
    """Operate on local fixture repositories with an independent commit identity."""
    return subprocess.check_output(
        [
            "git",
            "-C",
            str(repo),
            "-c",
            "user.name=Build Fixture",
            "-c",
            "user.email=fixture@example.test",
            "-c",
            "commit.gpgSign=false",
            *args,
        ],
        text=True,
        timeout=10,
    ).strip()


class _RustBuildReached(Exception):
    """Stop where the prepared libSBML prefix would enter native compilation."""


def test_libsbml_checkout_uses_the_pin_and_rejects_a_dirty_cache(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Fetch the reviewed revision across a moved tag and recheck before reuse."""
    monkeypatch.delenv("LIBSBML_DIR", raising=False)
    upstream = tmp_path / "library"
    upstream.mkdir()
    _git(upstream, "init", "--quiet")
    library_file = upstream / "library.c"
    library_file.write_text("/* reviewed source */\n")
    _git(upstream, "add", "library.c")
    _git(upstream, "commit", "--quiet", "-m", "reviewed")
    revision = _git(upstream, "rev-parse", "HEAD")
    _git(upstream, "tag", "v5.21.2")
    library_file.write_text("/* current tag */\n")
    _git(upstream, "commit", "--quiet", "-am", "new release source")
    _git(upstream, "tag", "--force", "v5.21.2")
    assert _git(upstream, "rev-parse", "v5.21.2") != revision

    core = tmp_path / "core"
    (core / "scripts").mkdir(parents=True)
    _git(core, "init", "--quiet")
    (core / "scripts/build-libsbml.sh").write_text("VERSION=v5.21.2\n")
    _git(core, "add", "scripts")
    _git(core, "commit", "--quiet", "-m", "core")
    pin = {"revision": _git(core, "rev-parse", "HEAD")}

    fixture_builder = tmp_path / "build_native.py"
    shutil.copyfile(Path(__file__).parents[1] / fixture_builder.name, fixture_builder)
    (tmp_path / "libsbml-source.json").write_text(
        json.dumps(
            {"repository": upstream.as_uri(), "revision": revision, "version": "5.21.2"}
        )
    )
    builder = _builder(fixture_builder)
    real_run = builder.run
    checkouts: list[Path] = []

    def build_stub(
        arguments: list[str], cwd: Path, env: dict[str, str] | None = None
    ) -> None:
        """Keep actual Git operations and stop before compiling either library."""
        if arguments[0] == "git":
            real_run(arguments, cwd, env)
            return
        assert env is not None
        if arguments[0] == "bash":
            build_root = Path(env["LIBSBML_BUILD_ROOT"])
            checkout = build_root / "libsbml"
            assert _git(checkout, "rev-parse", "HEAD") == revision
            assert (checkout / "library.c").read_text() == "/* reviewed source */\n"
            checkouts.append(checkout)
            for artifact in ("include/sbml/SBMLTypes.h", "lib/libsbml-static.a"):
                marker = build_root / "prefix" / artifact
                marker.parent.mkdir(parents=True, exist_ok=True)
                marker.touch()
            return
        assert Path(env["LIBSBML_DIR"]).name == "prefix"
        raise _RustBuildReached

    monkeypatch.setattr(builder, "run", build_stub)
    with pytest.raises(_RustBuildReached):
        builder.build_core(core, tmp_path / "wheels", pin)

    (checkouts[0] / "library.c").write_text("/* local edit */\n")
    with pytest.raises(RuntimeError, match="cached libSBML source must be clean"):
        builder.build_core(core, tmp_path / "wheels", pin)
