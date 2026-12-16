"""Verify static public model assets or refresh registered repositories from stable releases."""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import quote, urlencode, urlparse
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "frontend/public"
INDEX = PUBLIC / "data/examples.json"
REGISTRY = PUBLIC / "data/repositories.json"
LIMIT = 100 * 1024 * 1024
BIOMODELS = "https://www.biomodels.org"
# Licenses which permit mirroring a model with its attribution, as the release README names
# them in its Models line. Any other license is reviewed before it is added here.
MODEL_LICENSES = {
    "CC BY-SA 4.0": "https://creativecommons.org/licenses/by-sa/4.0/",
    "MIT": "https://opensource.org/license/mit",
}


def redistribution_license(readme: str) -> str | None:
    """Return the URL of the license the README's Models line names, if it permits mirroring."""
    for models in re.findall(r"Models([^\n]*)", readme, re.IGNORECASE):
        for name, url in MODEL_LICENSES.items():
            if re.search(rf"(?<![\w-]){re.escape(name)}(?![\w-])", models):
                return url
    return None


def download(url: str, limit: int = LIMIT) -> bytes:
    """Read a bounded public resource; authenticate only the fixed GitHub API host."""
    headers = {
        "User-Agent": "sbml4humans-catalog",
        "Accept": "application/vnd.github+json",
    }
    if urlparse(url).hostname == "api.github.com" and (
        token := os.environ.get("GH_TOKEN")
    ):
        headers["Authorization"] = f"Bearer {token}"
    authorization = headers.pop("Authorization", None)
    request = Request(url, headers=headers)
    if authorization:
        request.add_unredirected_header("Authorization", authorization)
    with urlopen(request, timeout=60) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError("The public catalog resource exceeds its byte budget.")
    return data


def verify() -> None:
    """Check every model checksum and the release-to-mirror mapping without a network."""
    index = json.loads(INDEX.read_text())
    biomodels = PUBLIC / "data/biomodels.json"
    curated = json.loads(biomodels.read_text())["models"] if biomodels.exists() else []
    seen: set[str] = set()
    for item in [
        *index["examples"],
        *index.get("sources", {}).values(),
        *(model for model in curated if model.get("asset")),
    ]:
        asset = item["asset"]
        if asset.endswith(".gz"):
            raise ValueError(
                "Store gzip assets with a .bin suffix to prevent transport decoding."
            )
        path = (PUBLIC / asset).resolve()
        if not path.is_relative_to(PUBLIC.resolve()) or not path.is_file():
            raise ValueError(f"Missing or escaping model asset: {asset}")
        if (
            path.stat().st_size > LIMIT
            or hashlib.sha256(path.read_bytes()).hexdigest() != item["sha256"]
        ):
            raise ValueError(f"Model checksum or size differs: {asset}")
    for item in index["examples"]:
        if item["id"] in seen:
            raise ValueError(f"Duplicate example identifier: {item['id']}")
        seen.add(item["id"])
    for repository in json.loads(REGISTRY.read_text()):
        for asset in (repository.get("release") or {}).get("assets", []):
            if asset["url"] not in index.get("sources", {}):
                raise ValueError(
                    f"Research release is not mirrored: {repository['id']}"
                )
    print(
        f"Verified {len(seen)} examples and {len(index.get('sources', {}))} public source mirrors."
    )


def add_biomodel(identifier: str) -> None:
    """Bundle an original, checksum-verified curated ODE model from BioModels."""
    if not re.fullmatch(r"BIOMD\d{10}", identifier):
        raise ValueError("Use a curated BioModels identifier, such as BIOMD0000000206.")
    metadata = json.loads(
        download(f"{BIOMODELS}/{identifier}?format=json", 2 * 1024 * 1024)
    )
    if (
        metadata.get("publicationId") != identifier
        or metadata.get("curationStatus") != "CURATED"
        or (metadata.get("modellingApproach") or {}).get("name")
        != "ordinary differential equation model"
    ):
        raise ValueError("The BioModels record is not the requested curated ODE model.")
    model_file = next(
        (
            item
            for item in metadata.get("files", {}).get("main", [])
            if re.fullmatch(r"[\w.-]+\.(?:xml|sbml)", item.get("name", ""))
        ),
        None,
    )
    if model_file is None:
        raise ValueError("The BioModels record has no main SBML file.")
    name = model_file["name"]
    source = f"{BIOMODELS}/model/download/{identifier}?{urlencode({'filename': name})}"
    content = download(source)
    digest = hashlib.sha256(content).hexdigest()
    if digest != model_file.get("sha256sum") or len(content) != int(
        model_file["fileSize"]
    ):
        raise ValueError(
            "The BioModels model differs from its published checksum or size."
        )
    if b"creativecommons.org/publicdomain/zero/1.0" not in content:
        raise ValueError("Review the model redistribution license before bundling it.")
    prettier = ROOT / "frontend/node_modules/.bin/prettier"
    if not prettier.exists():
        raise RuntimeError("Run npm ci in frontend/ before adding a bundled model.")
    with tempfile.TemporaryDirectory(prefix="sbml4humans-biomodel-") as temporary:
        staged = Path(temporary) / name
        staged.write_bytes(content)
        packages = json.loads(
            subprocess.check_output(
                ["node", str(ROOT / "tools/catalog_summary.mjs"), str(staged)],
                text=True,
            )
        )
        asset = f"data/models/examples/{name}"
        entry = {
            "id": identifier,
            "location": None,
            "name": metadata.get("name") or identifier,
            "description": metadata.get("description"),
            "packages": packages,
            "asset": asset,
            "sha256": digest,
            "filename": name,
            "source": source,
            "license": "https://creativecommons.org/publicdomain/zero/1.0/",
            "attribution": f"{BIOMODELS}/{identifier}",
        }
        index = json.loads(INDEX.read_text())
        index["examples"] = [
            item for item in index["examples"] if item["id"] != identifier
        ]
        index["examples"].append(entry)
        index.setdefault("sources", {})[source] = {
            key: entry[key]
            for key in (
                "asset",
                "sha256",
                "filename",
                "source",
                "license",
                "attribution",
            )
        }
        prepared = Path(temporary) / "examples.json"
        prepared.write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n")
        subprocess.run([str(prettier), "--write", str(prepared)], check=True)
        target = PUBLIC / asset
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(staged, target)
        shutil.copyfile(prepared, INDEX)
    verify()


def update() -> bool:
    """Refresh stable OMEX releases atomically after license and parser checks."""
    prettier = ROOT / "frontend/node_modules/.bin/prettier"
    if not prettier.exists():
        raise RuntimeError("Run npm ci in frontend/ before refreshing the catalog.")
    repositories = json.loads(REGISTRY.read_text())
    index = json.loads(INDEX.read_text())
    changed = False
    with tempfile.TemporaryDirectory(prefix="sbml4humans-catalog-") as temporary:
        staging = Path(temporary)
        for repository in repositories:
            match = re.fullmatch(
                r"https://github.com/([\w.-]+/[\w.-]+-model)", repository["repository"]
            )
            if not match:
                raise ValueError("Register a public GitHub *-model repository.")
            slug = match[1]
            repository.setdefault("id", slug.split("/")[1])
            if not re.fullmatch(r"[\w.-]{1,150}", repository["id"]) or repository[
                "id"
            ] in {".", ".."}:
                raise ValueError("A repository ID must be a plain directory name.")
            if repository.get("category") not in {"pbpk", "tissue"}:
                raise ValueError("Classify each model repository as pbpk or tissue.")
            repository.setdefault(
                "title",
                repository["id"].removesuffix("-model").replace("-", " ").title(),
            )
            repository.setdefault("summary", None)
            repository.setdefault("website", None)
            repository.setdefault("packages", None)
            repository.setdefault("release", None)
            release = json.loads(
                download(
                    f"https://api.github.com/repos/{slug}/releases/latest",
                    4 * 1024 * 1024,
                )
            )
            tag = release["tag_name"]
            if release.get("draft") or release.get("prerelease"):
                raise ValueError(f"The latest stable release is unavailable: {slug}")
            assets = [
                item
                for item in release.get("assets", [])
                if item["name"].lower().endswith(".omex")
            ]
            current = repository.get("release") or {}
            model_path = repository.get("modelPath")
            if not assets:
                if (
                    not isinstance(model_path, str)
                    or any(part in {".", ".."} for part in model_path.split("/"))
                    or not re.fullmatch(
                        r"(?:[\w.-]+/)*[\w.-]+\.(?:xml|sbml|omex)", model_path
                    )
                ):
                    raise ValueError(
                        f"The release has no OMEX asset or registered model path: {slug}"
                    )
                if current.get("releaseTag") == tag:
                    continue
                # Older research repositories publish tagged SBML instead of release assets.
                # Resolve their tag to an immutable commit before mirroring the registered file.
                commit = json.loads(
                    download(
                        f"https://api.github.com/repos/{slug}/commits/{quote(tag, safe='')}",
                        4 * 1024 * 1024,
                    )
                )["sha"]
                if not re.fullmatch(r"[a-f0-9]{40}", commit):
                    raise ValueError(
                        "The release tag did not resolve to an immutable revision."
                    )
                assets = [
                    {
                        "name": Path(model_path).name,
                        "size": None,
                        "browser_download_url": f"https://raw.githubusercontent.com/{slug}/{commit}/{model_path}",
                    }
                ]
            elif (
                current.get("releaseTag") == tag
                and [(item["name"], item["size"]) for item in current.get("assets", [])]
                == [(item["name"], item["size"]) for item in assets]
                and all(
                    not asset.get("digest", "")
                    or asset["digest"]
                    == "sha256:"
                    + index.get("sources", {})
                    .get(asset["browser_download_url"], {})
                    .get("sha256", "")
                    for asset in assets
                )
            ):
                continue
            readme = download(
                f"https://raw.githubusercontent.com/{slug}/{quote(tag, safe='')}/README.md",
                2 * 1024 * 1024,
            ).decode()
            model_license = redistribution_license(readme)
            if model_license is None:
                raise ValueError(
                    f"Review the model redistribution license before mirroring {slug}@{tag}."
                )
            staged: list[Path] = []
            summaries = []
            for asset in assets:
                name = asset["name"]
                if not isinstance(name, str) or not re.fullmatch(
                    r"[^/\\\x00-\x1f]{1,255}", name
                ):
                    raise ValueError("A release asset has an unsafe filename.")
                origin = asset["browser_download_url"]
                if not isinstance(origin, str):
                    raise ValueError("A release asset has no download URL.")
                if not (
                    origin.startswith(repository["repository"] + "/releases/download/")
                    or (
                        model_path
                        and origin.startswith(
                            f"https://raw.githubusercontent.com/{slug}/"
                        )
                    )
                ):
                    raise ValueError(
                        "A release asset leaves its registered repository."
                    )
                target = (
                    staging
                    / "data/models/repositories"
                    / repository["id"]
                    / quote(tag, safe="")
                    / name
                )
                target.parent.mkdir(parents=True, exist_ok=True)
                content = download(origin)
                if asset["size"] is not None and len(content) != asset["size"]:
                    raise ValueError("The release asset size changed during download.")
                digest = asset.get("digest")
                if digest and digest != "sha256:" + hashlib.sha256(content).hexdigest():
                    raise ValueError(
                        "The downloaded release asset differs from its GitHub digest."
                    )
                target.write_bytes(content)
                staged.append(target)
                summaries.append({"name": name, "url": origin, "size": len(content)})
                index.setdefault("sources", {})[origin] = {
                    "asset": target.relative_to(staging).as_posix(),
                    "sha256": hashlib.sha256(content).hexdigest(),
                    "filename": name,
                    "source": origin,
                    "license": model_license,
                    "attribution": repository["repository"],
                }
            packages = subprocess.check_output(
                ["node", str(ROOT / "tools/catalog_summary.mjs"), *map(str, staged)],
                cwd=ROOT,
                text=True,
                timeout=120,
            )
            repository["packages"] = json.loads(packages)
            repository["release"] = {
                "releaseTag": tag,
                "releaseUrl": release["html_url"],
                "publishedAt": release.get("published_at"),
                "assets": summaries,
                "stale": False,
            }
            print(f"Staged {slug} at {tag}")
            changed = True
        if changed:
            # No public file changes occur until all downloads and parsing have succeeded.
            shutil.copytree(staging / "data", PUBLIC / "data", dirs_exist_ok=True)
            REGISTRY.write_text(
                json.dumps(repositories, ensure_ascii=False, indent=2) + "\n"
            )
            INDEX.write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n")
            prettier = ROOT / "frontend/node_modules/.bin/prettier"
            if not prettier.exists():
                raise RuntimeError(
                    "Run npm ci in frontend/ before refreshing the catalog."
                )
            subprocess.run(
                [str(prettier), "--write", str(REGISTRY), str(INDEX)],
                cwd=ROOT / "frontend",
                check=True,
            )
    verify()
    return changed


def main() -> None:
    """Verify frozen models or adopt latest stable releases from registered repositories."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--update", action="store_true", help="Refresh the latest stable OMEX releases"
    )
    parser.add_argument(
        "--add-biomodel", metavar="BIOMD_ID", help="Bundle a curated ODE model"
    )
    args = parser.parse_args()
    if args.add_biomodel:
        add_biomodel(args.add_biomodel)
    elif args.update:
        update()
    else:
        verify()


if __name__ == "__main__":
    main()
