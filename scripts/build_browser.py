"""Build and verify the pinned browser validation and complete-model export libraries."""

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import tarfile
import tempfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "frontend/src/parsing/native"
ARTIFACTS = [
    "validator.mjs",
    "sbml4humans_validation.wasm",
    "antimony.mjs",
    "antimony.wasm",
]
MANIFEST = ROOT / "browser-artifacts.json"


def run(
    arguments: list[str], *, cwd: Path = ROOT, env: dict[str, str] | None = None
) -> None:
    """Run a build command without shell interpolation."""
    subprocess.run(arguments, cwd=cwd, env=env, check=True)


def checkout(path: Path, pin: dict[str, str]) -> None:
    """Use a detached, immutable source checkout and reject a modified build cache."""
    if not path.exists():
        run(
            [
                "git",
                "clone",
                "--filter=blob:none",
                "--no-checkout",
                pin["repository"],
                str(path),
            ]
        )
    else:
        dirty = subprocess.check_output(
            ["git", "status", "--porcelain", "--untracked-files=no"],
            cwd=path,
            text=True,
        )
        if dirty.strip():
            raise RuntimeError(f"The cached source is modified: {path}")
    run(["git", "fetch", "--depth=1", "origin", pin["revision"]], cwd=path)
    run(["git", "checkout", "--detach", pin["revision"]], cwd=path)


def antimony_patch(pin: dict[str, str]) -> Path:
    """Verify the compatibility patch declared by the Antimony source pin."""
    name = pin.get("patch")
    expected = pin.get("patchSha256")
    if not name or not expected:
        raise ValueError(
            "The Antimony patch requires a path and SHA-256 in browser-source.json."
        )
    patch = ROOT / name
    if hashlib.sha256(patch.read_bytes()).hexdigest() != expected:
        raise ValueError(
            f"Antimony patch checksum differs from browser-source.json: {patch}"
        )
    return patch


def source_checksum(source: Path) -> str:
    """Hash the archived inputs, including their relative paths."""
    if source.is_symlink() or not source.is_dir():
        raise RuntimeError(f"Missing Antimony source overlay: {source}")
    digest = hashlib.sha256()
    for path in sorted(source.rglob("*")):
        if path.is_symlink() or not (path.is_dir() or path.is_file()):
            raise RuntimeError(f"Unexpected entry in Antimony source overlay: {path}")
        if path.is_file():
            digest.update(path.relative_to(source).as_posix().encode())
            digest.update(b"\0")
            with path.open("rb") as file:
                digest.update(hashlib.file_digest(file, "sha256").digest())
    return digest.hexdigest()


def antimony_source(checkout_path: Path, pin: dict[str, str], patch: Path) -> Path:
    """Build from a verified patched archive while keeping the pinned checkout clean."""
    overlay = checkout_path.with_name(
        f"antimony-{pin['revision']}-{pin['patchSha256']}"
    )
    source = overlay / "source"
    checksum = overlay / "source.sha256"
    if overlay.exists():
        if (
            checksum.is_symlink()
            or not checksum.is_file()
            or source_checksum(source) != checksum.read_text().strip()
        ):
            raise RuntimeError(
                f"The cached Antimony source overlay is modified: {overlay}"
            )
        return source

    with tempfile.TemporaryDirectory(
        prefix="antimony-archive-", dir=overlay.parent
    ) as temp:
        temporary = Path(temp)
        archive = temporary / "source.tar"
        run(
            ["git", "archive", "--output", str(archive), pin["revision"]],
            cwd=checkout_path,
        )
        prepared = temporary / "overlay"
        extracted = prepared / source.name
        extracted.mkdir(parents=True)
        with tarfile.open(archive) as tar:
            tar.extractall(extracted, filter="data")
        run(["git", "apply", str(patch)], cwd=extracted)
        (prepared / checksum.name).write_text(source_checksum(extracted) + "\n")
        prepared.rename(overlay)
    return source


def snapshot() -> dict[str, object]:
    """Record reviewed source pins and SHA256 checksums of generated browser artifacts."""
    pins = json.loads((ROOT / "browser-source.json").read_text())
    antimony_patch(pins["antimony"])
    return {
        "sources": pins,
        "parser": json.loads((ROOT / "parser-source.json").read_text()),
        "artifacts": {
            name: hashlib.sha256((OUTPUT / name).read_bytes()).hexdigest()
            for name in ARTIFACTS
        },
    }


def build(cache: Path, core: Path | None) -> None:
    """Compile all browser libraries with one pinned SDK and bounded compiler concurrency."""
    pins = json.loads((ROOT / "browser-source.json").read_text())
    patch = antimony_patch(pins["antimony"])
    cache.mkdir(parents=True, exist_ok=True)
    sdk = cache / "emsdk"
    checkout(sdk, pins["emscripten"])
    run(["python3", str(sdk / "emsdk.py"), "install", pins["emscripten"]["version"]])
    run(["python3", str(sdk / "emsdk.py"), "activate", pins["emscripten"]["version"]])
    sources = cache / "sources"
    sources.mkdir(exist_ok=True)
    for name in ("expat", "libsbml", "antimony", "sbmlnetwork"):
        checkout(sources / name, pins[name])
    antimony = antimony_source(sources / "antimony", pins["antimony"], patch)
    if core is None:
        core = sources / "core"
        checkout(core, json.loads((ROOT / "parser-source.json").read_text()))
    parser_pin = json.loads((ROOT / "parser-source.json").read_text())
    actual = subprocess.check_output(
        ["git", "rev-parse", "HEAD"], cwd=core, text=True
    ).strip()
    dirty = subprocess.check_output(
        ["git", "status", "--porcelain", "--untracked-files=no"], cwd=core, text=True
    ).strip()
    if actual != parser_pin["revision"] or dirty:
        raise RuntimeError(
            "The browser core source must be clean and match parser-source.json."
        )
    environment = dict(os.environ)
    # Shell text is constant; the SDK path is a positional argument, never interpolated.
    exported = subprocess.check_output(
        [
            "bash",
            "-c",
            'source "$1" >/dev/null 2>&1; env -0',
            "bash",
            str(sdk / "emsdk_env.sh"),
        ]
    )
    for item in exported.decode().split("\0"):
        key, separator, value = item.partition("=")
        if separator:
            environment[key] = value
    environment.pop("RUSTFLAGS", None)
    cargo_home = Path(
        environment.get("CARGO_HOME", str(Path.home() / ".cargo"))
    ).resolve()
    environment["CARGO_ENCODED_RUSTFLAGS"] = "\x1f".join(
        [
            f"--remap-path-prefix={core}=/sbml4humans-core",
            f"--remap-path-prefix={cargo_home}=/cargo",
        ]
    )
    environment["SOURCE_DATE_EPOCH"] = "0"
    environment["BROWSER_SDK_ROOT_REAL"] = str(sdk.resolve())
    environment.update(
        ANTIMONY_SOURCE=str(antimony),
        BROWSER_BUILD_ROOT=str(cache),
        BROWSER_OUTPUT=str(OUTPUT),
        REPO_ROOT=str(ROOT),
    )
    run(["bash", "scripts/browser/build-libraries.sh"], env=environment)
    environment.update(
        LIBSBML_DIR=str(cache / "prefix"),
        CARGO_BUILD_JOBS="2",
        CARGO_TARGET_DIR=str(cache / "target"),
        CXXFLAGS=f"-fwasm-exceptions -ffile-prefix-map={cache}=/browser-build -ffile-prefix-map={sdk.resolve()}=/emsdk",
    )
    run(
        [
            "rustup",
            "target",
            "add",
            "--toolchain",
            "1.100.0",
            "wasm32-unknown-emscripten",
        ],
        env=environment,
    )
    flags = [
        "-Wno-deprecated",
        "-sMODULARIZE=1",
        "-sEXPORT_ES6=1",
        "-sENVIRONMENT=worker",
        "-sALLOW_MEMORY_GROWTH=1",
        "-sMAXIMUM_MEMORY=1073741824",
        "-sINVOKE_RUN=0",
        "-sDEFAULT_TO_CXX=1",
        "-sSTACK_SIZE=8388608",
        "-sINITIAL_MEMORY=33554432",
        "-sEXPORTED_RUNTIME_METHODS=HEAPU8",
        "-sEXPORTED_FUNCTIONS=_validation_alloc,_validation_prepare,_validation_entry,_validation_rule,_validation_output_ptr,_validation_output_len,_main",
    ]
    arguments = [
        "cargo",
        "rustc",
        "--locked",
        "-p",
        "sbml4humans-browser-validation",
        "--profile",
        "wasm",
        "--target",
        "wasm32-unknown-emscripten",
        "--",
    ]
    for flag in flags:
        arguments.extend(["-C", f"link-arg={flag}"])
    # Cargo does not track rebuilt external static libraries. Force the final
    # validator link so a changed native pin cannot reuse an older linked binary.
    run(
        [
            "cargo",
            "clean",
            "-p",
            "sbml4humans-browser-validation",
            "--profile",
            "wasm",
            "--target",
            "wasm32-unknown-emscripten",
        ],
        cwd=core,
        env=environment,
    )
    run(arguments, cwd=core, env=environment)
    target = cache / "target/wasm32-unknown-emscripten/wasm"
    OUTPUT.mkdir(parents=True, exist_ok=True)
    shutil.copy2(target / "sbml4humans-validation.js", OUTPUT / "validator.mjs")
    shutil.copy2(
        target / "sbml4humans_validation.wasm", OUTPUT / "sbml4humans_validation.wasm"
    )
    run(["bash", "scripts/browser/build-antimony.sh"], env=environment)
    licenses = {
        "libsbml-LICENSE.txt": sources / "libsbml/LICENSE.txt",
        "libsbml-COPYING.txt": sources / "libsbml/COPYING.txt",
        "expat-LICENSE.txt": sources / "expat/COPYING",
        "antimony-LICENSE.txt": sources / "antimony/LICENSE.txt",
        "sbmlnetwork-LICENSE.txt": sources / "sbmlnetwork/LICENSE",
        "emscripten-LICENSE.txt": sdk / "upstream/emscripten/LICENSE",
        "sbml4humans-core-LICENSE.txt": core / "LICENSE",
    }
    for directory in [ROOT / "python/licenses", ROOT / "frontend/public/licenses"]:
        directory.mkdir(parents=True, exist_ok=True)
        for name, source in licenses.items():
            shutil.copy2(source, directory / name)


def main() -> None:
    """Build, update provenance or verify shipped bytes against the reviewed manifest."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--build-root", type=Path, default=Path("/tmp/sbml4humans-browser-build")
    )
    parser.add_argument(
        "--source-core", type=Path, help="Use an explicit development core checkout"
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Verify committed pins and artifact checksums",
    )
    parser.add_argument(
        "--verify-build",
        action="store_true",
        help="Rebuild before comparing committed checksums",
    )
    args = parser.parse_args()
    if not args.check or args.verify_build:
        build(
            args.build_root.resolve(),
            args.source_core.resolve() if args.source_core else None,
        )
    generated = snapshot()
    if args.check:
        if not MANIFEST.exists() or json.loads(MANIFEST.read_text()) != generated:
            raise SystemExit(
                "Browser artifacts differ from their reviewed pins or checksums. Rebuild them."
            )
        print("Pinned browser libraries and checksums verified.")
    else:
        MANIFEST.write_text(json.dumps(generated, indent=2) + "\n")


if __name__ == "__main__":
    main()
