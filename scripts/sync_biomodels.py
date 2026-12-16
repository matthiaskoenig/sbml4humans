"""Mirror the complete curated ODE catalog with pinned, original BioModels files."""

import argparse
import gzip
import hashlib
import json
import re
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import quote, urlencode

from tools.refresh_catalog import BIOMODELS, LIMIT, PUBLIC, ROOT, download


def curated_models(query: str) -> list[dict]:
    """Fetch every provider page and reject a partial or changing result set."""
    models: list[dict] = []
    offset = 0
    while True:
        params = urlencode(
            {
                "query": query,
                "offset": offset,
                "numResults": 100,
                "sort": "id-asc",
                "format": "json",
            }
        )
        page = json.loads(download(f"{BIOMODELS}/search?{params}", 2 * 1024 * 1024))
        found = page.get("models", [])
        if not found:
            raise ValueError("BioModels returned an incomplete curated ODE catalog.")
        models.extend(found)
        offset += len(found)
        if offset >= int(page["matches"]):
            break
    if len(models) != page["matches"] or len({model["id"] for model in models}) != len(
        models
    ):
        raise ValueError(
            "The curated ODE catalog changed during discovery; retry the refresh."
        )
    return models


def model_detail(model: dict, pinned: dict, content: bytes) -> dict:
    """Read small preview fields from the same original SBML bytes as the report."""
    document = ET.fromstring(content)
    namespace = document.tag.split("}")[0] + "}"
    element = document.find(f"{namespace}model")
    if element is None:
        raise ValueError(f"The pinned file is not an SBML model: {model['id']}")
    notes = element.find(f"{namespace}notes")
    description = (
        " ".join(" ".join(notes.itertext()).split()) if notes is not None else ""
    )
    description = re.split(
        r"Terms of use|To the extent possible under law", description, flags=re.I
    )[0]
    annotations = []
    publication = None
    annotation = element.find(f"{namespace}annotation")
    if annotation is not None:
        for item in annotation.iter():
            resource = item.get(
                "{http://www.w3.org/1999/02/22-rdf-syntax-ns#}resource", ""
            )
            pubmed = re.search(
                r"(?:pubmed[:/]|pubmed\.ncbi\.nlm\.nih\.gov/)(\d+)", resource
            )
            if pubmed and publication is None:
                publication = {
                    "title": None,
                    "journal": None,
                    "year": None,
                    "url": f"https://pubmed.ncbi.nlm.nih.gov/{pubmed[1]}/",
                }
            if resource and len(resource) <= 300 and len(annotations) < 2:
                annotations.append(
                    {
                        "resource": "Identifier",
                        "accession": resource,
                        "name": None,
                    }
                )
    if publication and notes is not None:
        title = next(
            (node for node in notes.iter() if node.get("class") == "bibo:title"), None
        )
        if title is not None:
            publication["title"] = " ".join(" ".join(title.itertext()).split())[:300]
    return {
        **model,
        "url": f"{BIOMODELS}/{model['id']}",
        "description": description[:250] or None,
        "curation": "curated",
        "formatVersion": f"L{document.get('level')}V{document.get('version')}",
        "publication": publication,
        "annotations": annotations,
        "revision": pinned["revision"],
    }


def sync(cache: Path | None, index: Path | None, selection: Path | None) -> None:
    """Publish a complete static snapshot only after every source checksum passes."""
    source = json.loads((ROOT / "biomodels-source.json").read_text())
    selected = selection.read_bytes() if selection else download(source["selection"])
    if hashlib.sha256(selected).hexdigest() != source["selectionSha256"]:
        raise ValueError("The pinned BioModels selection checksum differs.")
    pinned = {entry["id"]: entry for entry in json.loads(selected)["entries"]}
    if index:
        discovered = json.loads(index.read_text())
        if discovered["query"] != source["query"] or discovered["total"] != len(
            discovered["models"]
        ):
            raise ValueError(
                "The discovery index is not the complete requested ODE catalog."
            )
        models = discovered["models"]
    else:
        models = curated_models(source["query"])
    models = sorted(models, key=lambda model: model["id"])
    if len({model["id"] for model in models}) != len(models):
        raise ValueError("The ODE catalog has duplicate identifiers.")
    with tempfile.TemporaryDirectory(prefix="sbml4humans-biomodels-") as temporary:
        staging = Path(temporary)

        def mirror(model: dict) -> dict:
            identifier = model["id"]
            if not re.fullmatch(r"BIOMD\d{10}", identifier):
                raise ValueError(
                    "The ODE catalog contains an invalid curated identifier."
                )
            entry = pinned[identifier]
            sbml = entry.get("sbml")
            # Preserve records that do not have a local SBML mirror.
            if sbml is None or identifier in source["sourceOnly"]:
                return {
                    "id": identifier,
                    "name": model["name"],
                    "format": model["format"],
                    "url": f"{BIOMODELS}/{identifier}",
                    "description": None,
                    "curation": "curated",
                    "formatVersion": None,
                    "publication": None,
                    "annotations": [],
                    "files": [],
                }
            name = sbml["file"]
            if Path(name).name != name or "\\" in name:
                raise ValueError("The pinned SBML filename is unsafe.")
            url = f"{BIOMODELS}/model/download/{identifier}.{entry['revision']}?filename={quote(name)}"
            cached = cache / identifier / name if cache else None
            asset = f"data/models/biomodels/{identifier}.xml.bin"
            existing = PUBLIC / asset
            content = None
            if existing.is_file():
                try:
                    with gzip.open(existing, "rb") as compressed:
                        previous = compressed.read(LIMIT + 1)
                    if hashlib.sha256(previous).hexdigest() == sbml["sha256"]:
                        content = previous
                except (OSError, EOFError):
                    pass
            if content is None:
                content = (
                    cached.read_bytes()
                    if cached and cached.is_file()
                    else download(url)
                )
            if (
                len(content) > LIMIT
                or hashlib.sha256(content).hexdigest() != sbml["sha256"]
            ):
                raise ValueError(f"The original model checksum differs: {identifier}")
            detail = model_detail(
                {key: model[key] for key in ("id", "name", "format")}, entry, content
            )
            compressed = gzip.compress(content, mtime=0)
            target = staging / asset
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(compressed)
            return {
                **detail,
                "asset": asset,
                "sha256": hashlib.sha256(compressed).hexdigest(),
                "sourceSha256": sbml["sha256"],
                "filename": name + ".gz",
                "files": [
                    {"name": name, "format": "SBML", "url": url, "size": len(content)}
                ],
            }

        with ThreadPoolExecutor(max_workers=4) as pool:
            rows = list(pool.map(mirror, models))
        catalog = {
            "generator": "scripts/sync_biomodels.py",
            "updated": datetime.now(UTC).date().isoformat(),
            "query": source["query"],
            "selection": source["selection"],
            "license": source["license"],
            "licenseEvidence": source["licenseEvidence"],
            "models": rows,
        }
        output = staging / "data/biomodels.json"
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + "\n")
        subprocess.run(
            [str(ROOT / "frontend/node_modules/.bin/prettier"), "--write", str(output)],
            check=True,
        )
        if output.stat().st_size > 2 * 1024 * 1024:
            raise ValueError(
                f"The BioModels catalog exceeds the browser metadata budget: {output.stat().st_size} bytes."
            )
        shutil.copytree(staging / "data", PUBLIC / "data", dirs_exist_ok=True)
    print(
        f"Mirrored {sum(bool(row['files']) for row in rows)} SBML files in {len(rows)} curated ODE records."
    )


def main() -> None:
    """Refresh the static catalog, optionally reusing checksum-verified local source files."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--cache",
        type=Path,
        help="Read existing original files instead of downloading them",
    )
    parser.add_argument(
        "--index", type=Path, help="Read a complete provider search snapshot"
    )
    parser.add_argument(
        "--selection", type=Path, help="Read the pinned selection locally"
    )
    args = parser.parse_args()
    sync(args.cache, args.index, args.selection)


if __name__ == "__main__":
    main()
