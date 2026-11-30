"""Prepare audited native source pins and inventory statically linked dependencies."""

import argparse
import json
import re
import subprocess
import tomllib
from pathlib import Path
from typing import Any
from urllib.parse import quote
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
OSS_ADVISORY_URL = "https://api.osv.dev/v1/query"


def read_json(path: Path) -> Any:
    """Read a machine-readable inventory or pin."""
    return json.loads(path.read_text(encoding="utf-8"))


def save_json(path: Path, value: Any) -> None:
    """Write an inventory or audit artifact."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")


def checkout(repository: str, revision: str, destination: Path) -> None:
    """Fetch exactly the reviewed commit without resolving a mutable branch or tag."""
    if not re.fullmatch(r"https://github\.com/[\w.-]+/[\w.-]+\.git", repository):
        raise ValueError(f"Expected a public HTTPS GitHub repository: {repository}")
    if not re.fullmatch(r"[a-f0-9]{40}", revision):
        raise ValueError("The dependency revision must be a full Git commit.")
    destination.mkdir(parents=True)
    git = ["git", "-C", str(destination)]
    subprocess.run([*git, "init", "--quiet"], check=True, timeout=20)
    subprocess.run(
        [*git, "fetch", "--quiet", "--depth", "1", repository, revision],
        check=True,
        timeout=120,
    )
    subprocess.run(
        [*git, "checkout", "--quiet", "--detach", revision], check=True, timeout=30
    )


def libsbml_pin() -> dict[str, str]:
    """Load the exact source revision of the statically linked C++ library."""
    return read_json(ROOT / "backend/libsbml-source.json")


def prepare(source: Path) -> None:
    """Check out the exact core source and verify its native dependency version."""
    pin = read_json(ROOT / "parser-source.json")
    checkout(pin["repository"], pin["revision"], source)
    library = libsbml_pin()
    build = (source / "scripts/build-libsbml.sh").read_text(encoding="utf-8")
    if f"VERSION=v{library['version']}" not in build.splitlines():
        raise ValueError("The libSBML inventory is stale for the pinned core build.")


def libsbml_component() -> dict[str, Any]:
    """Represent the static C++ library which package scanners cannot reliably see."""
    pin = libsbml_pin()
    purl = f"pkg:github/sbmlteam/libsbml@{pin['revision']}"
    return {
        "type": "library",
        "name": "libSBML",
        "version": pin["version"],
        "bom-ref": purl,
        "purl": purl,
        "externalReferences": [
            {
                "type": "vcs",
                "url": f"{pin['repository'].removesuffix('.git')}/tree/{pin['revision']}",
            }
        ],
        "properties": [{"name": "sbml4humans:linkage", "value": "static"}],
    }


def osv_advisories(revision: str) -> list[dict[str, Any]]:
    """Retrieve published Git advisories for an exact commit, with bounded pagination."""
    query = {"commit": revision}
    advisories = []
    for _ in range(10):
        request = Request(
            OSS_ADVISORY_URL,
            data=json.dumps(query).encode(),
            headers={"Content-Type": "application/json", "Accept": "application/json"},
        )
        with urlopen(request, timeout=30) as response:
            content = response.read(4 * 1024 * 1024 + 1)
        if len(content) > 4 * 1024 * 1024:
            raise ValueError("The OSV advisory response exceeded its size limit.")
        result = json.loads(content)
        advisories.extend(result.get("vulns", []))
        if not (token := result.get("next_page_token")):
            return advisories
        query["page_token"] = token
    raise ValueError("The OSV advisory response exceeded its page limit.")


def audit(source: Path, output: Path) -> int:
    """Audit Git-only dependencies alongside the separately checked RustSec lockfile."""
    lock = tomllib.loads((source / "Cargo.lock").read_text(encoding="utf-8"))
    findings = []
    pin = read_json(ROOT / "parser-source.json")
    libsbml = libsbml_pin()
    revisions = {row["revision"]: row["repository"] for row in (pin, libsbml)}
    for package in lock["package"]:
        location = package.get("source", "")
        if location.startswith("git+"):
            url, _, revision = location[4:].rpartition("#")
            if not re.fullmatch(r"[a-f0-9]{40}", revision):
                raise ValueError(f"Unlocked Git dependency: {package['name']}")
            revisions[revision] = url.split("?", 1)[0]
    for revision, repository in revisions.items():
        matches = osv_advisories(revision)
        print(f"{repository}@{revision}: {len(matches)} published OSV records")
        for item in matches:
            print(f"  {item['id']}: https://osv.dev/vulnerability/{quote(item['id'])}")
        findings.append(
            {"repository": repository, "revision": revision, "advisories": matches}
        )
    save_json(output / "osv-git.json", findings)
    save_json(output / "libsbml-component.json", libsbml_component())
    return int(any(row["advisories"] for row in findings))


def add_image_component(path: Path) -> None:
    """Add the verified statically linked libSBML to the backend's image SBOM."""
    inventory = read_json(path)
    component = libsbml_component()
    components = inventory.setdefault("components", [])
    if component["bom-ref"] not in {row.get("bom-ref") for row in components}:
        components.append(component)
    save_json(path, inventory)


def main() -> int:
    """Run a specific native inventory task."""
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    prep = sub.add_parser("prepare")
    prep.add_argument("source", type=Path)
    check = sub.add_parser("audit")
    check.add_argument("source", type=Path)
    check.add_argument("output", type=Path)
    image = sub.add_parser("add-image-component")
    image.add_argument("sbom", type=Path)
    args = parser.parse_args()
    match args.command:
        case "prepare":
            prepare(args.source)
        case "audit":
            return audit(args.source, args.output)
        case "add-image-component":
            add_image_component(args.sbom)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
