"""Build CPython's two XML extensions against the image's shared Expat."""

import argparse
import hashlib
import os
import re
import shlex
import shutil
import subprocess
import sys
import sysconfig
import tarfile
import tempfile
import time
from pathlib import Path
from urllib.request import urlopen


MODULES = ("pyexpat", "_elementtree")
MAX_ARCHIVE_BYTES = 64 * 1024**2
DOWNLOAD_TIMEOUT = 120


def prepare(destination: Path) -> None:
    """Extract the module sources from the pinned Python image's source release."""
    version = os.environ["PYTHON_VERSION"]
    checksum = os.environ["PYTHON_SHA256"]
    if version != ".".join(map(str, sys.version_info[:3])) or not re.fullmatch(
        r"[a-f0-9]{64}", checksum
    ):
        raise ValueError("The Python image does not identify its exact source archive.")
    with tempfile.TemporaryDirectory() as temporary:
        archive = Path(temporary) / "python.tar.xz"
        deadline = time.monotonic() + DOWNLOAD_TIMEOUT
        with (
            urlopen(
                f"https://www.python.org/ftp/python/{version}/Python-{version}.tar.xz",
                timeout=15,
            ) as response,
            archive.open("wb") as target,
        ):
            size = 0
            while True:
                chunk = response.read1(min(64 * 1024, MAX_ARCHIVE_BYTES - size + 1))
                if time.monotonic() >= deadline:
                    raise TimeoutError(
                        "The CPython source download exceeded its deadline."
                    )
                if not chunk:
                    break
                size += len(chunk)
                if size > MAX_ARCHIVE_BYTES:
                    raise ValueError(
                        "The CPython source archive exceeds its size limit."
                    )
                target.write(chunk)
        with archive.open("rb") as downloaded:
            if hashlib.file_digest(downloaded, "sha256").hexdigest() != checksum:
                raise ValueError(
                    "The CPython source digest differs from the image pin."
                )
        with tarfile.open(archive, "r:xz") as sources:
            names = [
                name
                for module in MODULES
                for name in (f"{module}.c", f"clinic/{module}.c.h")
            ]
            for name in names:
                source = sources.extractfile(f"Python-{version}/Modules/{name}")
                if source is None:
                    raise ValueError(f"The CPython source archive lacks {name}.")
                target = destination / name
                target.parent.mkdir(parents=True, exist_ok=True)
                with source, target.open("wb") as output:
                    shutil.copyfileobj(source, output)


def build(source: Path, expat: Path, destination: Path) -> None:
    """Use the base image's extension compiler flags, headers and ABI suffix."""
    include = Path(sysconfig.get_path("include"))
    destination.mkdir(parents=True)
    suffix = sysconfig.get_config_var("EXT_SUFFIX")
    compiler = shlex.split(sysconfig.get_config_var("LDSHARED"))
    flags = shlex.split(sysconfig.get_config_var("CFLAGS"))
    shared = shlex.split(sysconfig.get_config_var("CCSHARED"))
    for module in MODULES:
        subprocess.run(
            [
                *compiler,
                *flags,
                *shared,
                f"-I{include}",
                f"-I{include / 'internal'}",
                "-isystem",
                str(expat / "include"),
                str(source / f"{module}.c"),
                f"-L{expat / 'lib'}",
                "-lexpat",
                "-s",
                "-o",
                str(destination / f"{module}{suffix}"),
            ],
            check=True,
        )


def main() -> None:
    """Prepare or build the exact image's Python extension."""
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    fetch = commands.add_parser("prepare")
    fetch.add_argument("destination", type=Path)
    compile_module = commands.add_parser("build")
    compile_module.add_argument("source", type=Path)
    compile_module.add_argument("expat", type=Path)
    compile_module.add_argument("destination", type=Path)
    args = parser.parse_args()
    if args.command == "prepare":
        prepare(args.destination)
    else:
        build(args.source, args.expat, args.destination)


if __name__ == "__main__":
    main()
