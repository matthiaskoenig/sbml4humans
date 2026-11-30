"""Release only matching semantic-version tags on commits already merged into develop."""

import ast
import json
import re
import subprocess
import sys
from pathlib import Path


def check(tag: str, root: Path) -> None:
    """Validate release metadata and the protected development ancestry."""
    if not re.fullmatch(r"(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)", tag):
        raise ValueError("Release tags must be unprefixed semantic versions.")
    source = ast.parse((root / "python/sbml4humans/__init__.py").read_text())
    version = next(
        ast.literal_eval(node.value)
        for node in source.body
        if isinstance(node, ast.Assign)
        and any(
            isinstance(target, ast.Name) and target.id == "__version__"
            for target in node.targets
        )
    )
    if (
        version != tag
        or json.loads((root / "frontend/package.json").read_text())["version"] != tag
    ):
        raise ValueError("The release tag must match both package versions.")
    if not (root / "release-notes" / f"{tag}.md").is_file():
        raise ValueError("The release requires reviewed release notes.")
    subprocess.run(
        ["git", "merge-base", "--is-ancestor", "HEAD", "origin/develop"],
        cwd=root,
        check=True,
    )


if __name__ == "__main__":
    check(sys.argv[1], Path(__file__).resolve().parents[1])
