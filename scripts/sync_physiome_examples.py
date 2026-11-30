"""Build the linked Physiome catalog from reviewed, pinned conversion evidence."""

import json
import subprocess
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent


def main() -> None:
    """Retain source identities and explicit failures without redistributing models."""
    evidence = json.loads(
        (ROOT / "development/cellml/physiome-verification.json").read_text()
    )
    models = []
    for model in evidence["models"]:
        if model["status"] not in {"pass", "fail"}:
            raise ValueError(f"Unverified Physiome entry: {model['id']}")
        if (
            not model["raw_url"].startswith("https://models.physiomeproject.org/")
            or f"/@@rawfile/{model['commit']}/" not in model["raw_url"]
            or len(model["sha256"]) != 64
        ):
            raise ValueError(f"Unpinned Physiome entry: {model['id']}")
        version = model["namespace"].split("/")[-1].removesuffix("#")
        models.append(
            {
                "id": model["id"],
                "title": model["title"],
                "exposureUrl": model["exposure_url"],
                "sourceUrl": model["raw_url"],
                "version": version,
                "available": model["status"] == "pass",
                "warnings": model.get("warnings", []),
                "reason": "; ".join(model.get("errors", [])),
            }
        )
    output = {
        "generator": "scripts/sync_physiome_examples.py",
        "collection": "https://github.com/matthiaskoenig/sbml2cellml/tree/0.6.0/physiome",
        "release": "0.6.0",
        "revision": "12ce37abca2831eeb0568c6016bcd8c30d04d1c4",
        "models": models,
    }
    target = ROOT / "frontend/src/data/physiome.json"
    target.write_text(json.dumps(output, indent=2, ensure_ascii=False) + "\n")
    subprocess.run(
        [
            "node",
            str(ROOT / "frontend/node_modules/prettier/bin/prettier.cjs"),
            "--write",
            str(target),
        ],
        check=True,
    )


if __name__ == "__main__":
    main()
