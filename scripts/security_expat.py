"""Check and inventory the pinned Expat shared library in the backend image."""

import argparse
import re
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import quote

from security_native import ROOT, checkout, osv_advisories, read_json, save_json


def prepare(destination: Path, pin: dict[str, str]) -> None:
    """Fetch the exact Expat commit and check its declared release version."""
    checkout(pin["repository"], pin["revision"], destination)
    project = (destination / "expat/CMakeLists.txt").read_text(encoding="utf-8")
    version = re.search(r"project\(expat\s+VERSION\s+(\d+\.\d+\.\d+)", project)
    if version is None or version[1] != pin["version"]:
        raise ValueError("The Expat inventory does not match the selected source.")


def audit(output: Path, pin: dict[str, str]) -> int:
    """Record published OSV advisories for the Expat revision."""
    from security_image_gate import exceptions

    findings = osv_advisories(pin["revision"])
    save_json(output, {**pin, "advisories": findings})
    reviewed = exceptions(
        ROOT / ".github/security-exceptions.json", datetime.now(UTC).date()
    )
    version = f"{pin['version']}@{pin['revision']}"
    failure = False
    print(
        f"{pin['repository']}@{pin['revision']}: {len(findings)} published OSV records"
    )
    for item in findings:
        print(f"  {item['id']}: https://osv.dev/vulnerability/{quote(item['id'])}")
        match = reviewed.get(("backend", "osv-git", item["id"], "Expat", version))
        if match is None:
            failure = True
        else:
            print(f"  Reviewed until {match['expires']} by {match['owner']}")
            print(f"  {match['reason']} ({match['tracking']})")
    return int(failure)


def python_component(source: Path) -> dict:
    """Record the Python source provenance inherited from the pinned image."""
    environment = dict(
        line.split("=", 1) for line in source.read_text(encoding="utf-8").splitlines()
    )
    version, checksum = environment["PYTHON_VERSION"], environment["PYTHON_SHA256"]
    if not re.fullmatch(r"\d+\.\d+\.\d+", version) or not re.fullmatch(
        r"[a-f0-9]{64}", checksum
    ):
        raise ValueError("The Python image has invalid source provenance.")
    purl = f"pkg:generic/cpython@{version}"
    return {
        "type": "application",
        "name": "CPython",
        "version": version,
        "bom-ref": purl,
        "purl": purl,
        "externalReferences": [
            {
                "type": "distribution",
                "url": f"https://www.python.org/ftp/python/{version}/Python-{version}.tar.xz",
                "hashes": [{"alg": "SHA-256", "content": checksum}],
            }
        ],
    }


def add_image_component(path: Path, pin: dict[str, str], python_source: Path) -> None:
    """Record the source-built components missed by OS package scanners."""
    inventory = read_json(path)
    components = inventory.setdefault("components", [])
    purl = f"pkg:github/libexpat/libexpat@{pin['revision']}"
    if purl not in {component.get("bom-ref") for component in components}:
        components.append(
            {
                "type": "library",
                "name": "Expat",
                "version": pin["version"],
                "bom-ref": purl,
                "purl": purl,
                "externalReferences": [
                    {
                        "type": "vcs",
                        "url": f"{pin['repository'].removesuffix('.git')}/tree/{pin['revision']}",
                    }
                ],
                "licenses": [{"license": {"id": "MIT"}}],
                "properties": [
                    {"name": "sbml4humans:linkage", "value": "shared"},
                    {
                        "name": "sbml4humans:location",
                        "value": "/usr/local/lib/libexpat.so.1",
                    },
                ],
            }
        )
    python = python_component(python_source)
    if python["bom-ref"] not in {component.get("bom-ref") for component in components}:
        components.append(python)
    save_json(path, inventory)


def main() -> int:
    """Prepare the Expat source or produce an audit artifact."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("prepare", "audit", "add-image-component"))
    parser.add_argument("path", type=Path)
    parser.add_argument("--python-source", type=Path)
    args = parser.parse_args()
    pin = read_json(ROOT / "backend/expat-source.json")
    match args.command:
        case "prepare":
            prepare(args.path, pin)
        case "audit":
            return audit(args.path, pin)
        case "add-image-component":
            if args.python_source is None:
                parser.error("add-image-component requires --python-source")
            add_image_component(args.path, pin, args.python_source)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
