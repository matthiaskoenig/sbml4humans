"""Build documentation with the canonical URL reported by GitHub Pages."""

import argparse
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urljoin, urlsplit


ROOT = Path(__file__).resolve().parents[1]


def configuration(site: str) -> str:
    """Keep the normal config while setting a verified public canonical docs URL."""
    url = urlsplit(site)
    if (
        url.scheme != "https"
        or not url.netloc
        or url.username
        or url.password
        or url.query
        or url.fragment
    ):
        raise ValueError("The Pages site URL must be a public HTTPS base URL.")
    docs = urljoin(site.rstrip("/") + "/", "docs/")
    return re.sub(
        r"^site_url = .*?$",
        "site_url = " + json.dumps(docs),
        (ROOT / "zensical.toml").read_text(),
        count=1,
        flags=re.MULTILINE,
    )


def main() -> None:
    """Build in the repository so all relative documentation paths remain valid."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--site-url",
        default=os.environ.get(
            "PAGES_URL", "https://matthiaskoenig.github.io/sbml4humans/"
        ),
    )
    args = parser.parse_args()
    descriptor, name = tempfile.mkstemp(prefix=".pages-", suffix=".toml", dir=ROOT)
    try:
        with os.fdopen(descriptor, "w") as stream:
            stream.write(configuration(args.site_url))
        subprocess.run(
            ["zensical", "build", "--config-file", name, "--clean", "--strict"],
            cwd=ROOT,
            check=True,
        )
    finally:
        Path(name).unlink(missing_ok=True)


if __name__ == "__main__":
    main()
