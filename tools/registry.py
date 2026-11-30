"""Generate the compact, licensed Identifiers.org namespace snapshot for browser metadata."""

import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path
from urllib.request import urlopen


ROOT = Path(__file__).resolve().parents[1]
DESTINATION = ROOT / "frontend/src/data/identifiers.json"


def generate() -> dict:
    """Read the exact public registry revision and retain only browser resolver fields."""
    pin = json.loads((ROOT / "registry-source.json").read_text())
    repository = pin["repository"].replace(
        "https://github.com/", "https://raw.githubusercontent.com/"
    )
    with urlopen(
        f"{repository}/{pin['revision']}/{pin['path']}", timeout=30
    ) as response:
        raw = response.read(16 * 1024 * 1024 + 1)
    if len(raw) > 16 * 1024 * 1024:
        raise ValueError("The registry snapshot exceeds its size budget.")
    source = json.loads(raw)
    namespaces = (
        source
        if isinstance(source, list)
        else source.get("payload", {}).get("namespaces")
    )
    if not isinstance(namespaces, list):
        raise ValueError("The public registry returned an unknown dataset format.")
    rows = {}
    for namespace in namespaces:
        prefix = namespace.get("prefix")
        if not isinstance(prefix, str) or not re.fullmatch(r"[\w.-]{1,100}", prefix):
            continue
        pattern = namespace.get("pattern", "")
        embedded_prefix = re.match(r"\^?\(?([\w.-]+):", pattern)
        rows[prefix] = {
            "name": namespace.get("name"),
            "embedded": bool(namespace.get("namespaceEmbeddedInLui")),
            "luiPrefix": embedded_prefix[1] if embedded_prefix else prefix.upper(),
            "providers": [
                {
                    "name": provider.get("name"),
                    "pattern": provider.get("urlPattern"),
                    "homepage": provider.get("resourceHomeUrl"),
                    "official": bool(provider.get("official")),
                }
                for provider in namespace.get("resources", [])
            ],
        }
    return {
        "generator": "tools.registry",
        "source": {
            **pin,
            "sha256": hashlib.sha256(raw).hexdigest(),
            "attribution": "Identifiers.org registry contributors",
        },
        "namespaces": dict(sorted(rows.items())),
    }


def main() -> None:
    """Generate the browser snapshot or verify that the committed snapshot matches its pin."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--verify-build", action="store_true")
    args = parser.parse_args()
    pin = json.loads((ROOT / "registry-source.json").read_text())
    if args.check:
        actual = json.loads(DESTINATION.read_text())
        if any(actual["source"].get(key) != value for key, value in pin.items()):
            raise SystemExit(
                "The namespace snapshot differs from its reviewed source pin."
            )
        if args.verify_build and actual != generate():
            raise SystemExit(
                "The rebuilt namespace snapshot differs from the committed snapshot."
            )
        print(f"Verified {len(actual['namespaces'])} Identifiers.org namespaces.")
    else:
        DESTINATION.write_text(
            json.dumps(generate(), ensure_ascii=False, indent=2) + "\n"
        )
        subprocess.run(
            [
                str(ROOT / "frontend/node_modules/.bin/prettier"),
                "--write",
                str(DESTINATION),
            ],
            check=True,
        )


if __name__ == "__main__":
    main()
